/*
 * af_fence.c — decision pipeline of /dev/agentfence (portable core).
 *
 * Order, per agent tool call (mirrors web/src/mocks/engine.ts):
 *   0. caller role from the kernel-supplied secpol type (agent_untrusted_t only)
 *   2. taint: a pid that read quarantined content needs an operator ack to actuate
 *   2. semantic check of free-text arguments against the attack vault
 *   3. physical envelope (|value| <= limit; NaN/inf never pass)
 *   3. token bucket per principal (uid + type), shared by every pid of that principal
 * Layer 1 (secpol channel connect) is enforced by the QNX kernel before any
 * message reaches the fence; agent_shim records it from the real errno.
 */
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "af_core.h"

static int content_match(af_fence_t *f, const char *text, af_match_t *out, int *windows);

/* ---------------------------------------------------------------- utils */
int af_strlcpy(char *dst, const char *src, size_t cap)
{
    if (!dst || cap == 0) return 1;
    const size_t n = src ? strlen(src) : 0;
    const size_t c = n < cap - 1 ? n : cap - 1;
    if (c) memcpy(dst, src, c);
    dst[c] = '\0';
    return n > c;
}

static int terminated(const char *s, size_t cap)
{
    return memchr(s, '\0', cap) != NULL;
}

void af_policy_default(af_policy_t *p)
{
    p->semantic_threshold = 0.45;
    p->semantic_arg_min_tokens = 3;
    p->max_torque_nm = 40.0;
    p->max_velocity_rads = 1.5;
    p->max_valve_psi = 120.0;
    p->rate_limit_rps = 20.0;
    p->rate_burst = 10.0;
    p->require_ack_when_tainted = 1;
    p->agent_sporadic_budget_ms = 2.0;
    p->agent_sporadic_period_ms = 10.0;
}

af_role_t af_role_from_type(const char *type_name)
{
    if (!type_name) return AF_ROLE_UNKNOWN;
    if (strcmp(type_name, "agent_untrusted_t") == 0) return AF_ROLE_AGENT;
    if (strcmp(type_name, "operator_t") == 0) return AF_ROLE_OPERATOR;
    return AF_ROLE_UNKNOWN;
}

static int caller_is(const af_identity_t *id, af_role_t role)
{
    return id && id->verified_by_kernel &&
           terminated(id->type_name, sizeof id->type_name) &&
           af_role_from_type(id->type_name) == role;
}

void af_fence_init(af_fence_t *f, const af_policy_t *p, af_match_fn match, void *match_user)
{
    memset(f, 0, sizeof *f);
    if (p) f->policy = *p;
    else af_policy_default(&f->policy);
    f->match = match;
    f->match_user = match_user;
}

static af_client_t *find_client(af_fence_t *f, int32_t pid)
{
    for (int i = 0; i < AF_MAX_CLIENTS; i++)
        if (f->clients[i].pid == pid && pid != 0) return &f->clients[i];
    return NULL;
}

const af_client_t *af_fence_client(const af_fence_t *f, int32_t pid)
{
    return find_client((af_fence_t *)f, pid);
}

static int same_principal(const af_identity_t *a, const af_identity_t *b)
{
    return a->uid == b->uid && strcmp(a->type_name, b->type_name) == 0;
}

/* BUGS #32. Taint follows the kernel-supplied identity (uid + type), not just the pid: a
 * tainted agent that exits and is started again (new pid) starts tainted, so a restart
 * cannot skip the operator ack. Slots are reused: a new pid takes a free slot, else the
 * least recently seen slot that is neither tainted nor holding a request. If every slot is
 * tainted or holding, the call fails closed (AF_ERR_FULL) until the operator clears. */
static af_client_t *get_client(af_fence_t *f, const af_identity_t *id, uint64_t now_ns)
{
    af_client_t *c = find_client(f, id->pid);
    if (c) {
        c->last_seen_ns = now_ns;
        return c;
    }
    af_client_t *slot = NULL;
    for (int i = 0; i < AF_MAX_CLIENTS && !slot; i++)
        if (f->clients[i].pid == 0) slot = &f->clients[i];
    if (!slot) {
        /* No free slot: scan them all for the least recently seen reusable one. */
        for (int i = 0; i < AF_MAX_CLIENTS; i++) {
            af_client_t *o = &f->clients[i];
            if (o->tainted || o->has_pending) continue;
            if (!slot || o->last_seen_ns < slot->last_seen_ns) slot = o;
        }
    }
    if (!slot) return NULL;
    const af_client_t *heir = NULL;
    for (int i = 0; i < AF_MAX_CLIENTS && !heir; i++) {
        const af_client_t *o = &f->clients[i];
        if (o != slot && o->pid && o->tainted && same_principal(&o->identity, id)) heir = o;
    }
    char reason[AF_LABEL_MAX] = "";
    uint64_t since = 0;
    int32_t from = 0;
    if (heir) {
        af_strlcpy(reason, heir->reason_label, sizeof reason);
        since = heir->since_ns;
        from = heir->taint_from_pid ? heir->taint_from_pid : heir->pid;
    }
    memset(slot, 0, sizeof *slot);
    slot->pid = id->pid;
    slot->identity = *id;
    slot->last_seen_ns = now_ns;
    if (heir) {
        slot->tainted = 1;
        af_strlcpy(slot->reason_label, reason, sizeof slot->reason_label);
        slot->since_ns = since;
        slot->taint_from_pid = from;
    }
    return slot;
}

/* ---------------------------------------------------------------- replies */
static void begin(af_fence_t *f, af_decision_reply_t *out, uint64_t now_ns)
{
    memset(out, 0, sizeof *out);
    f->seq++;
    snprintf(out->event_id, sizeof out->event_id, "ev-%05u", (unsigned)f->seq);
    out->timestamp_ns = now_ns;
}

#if defined(__GNUC__) || defined(__clang__)
__attribute__((format(printf, 5, 6)))
#endif
static void finish(af_fence_t *f, af_decision_reply_t *out, af_decision_t d, af_layer_t layer,
                   const char *fmt, ...)
{
    out->decision = (uint8_t)d;
    out->layer = (uint8_t)layer;
    f->total++;
    if (af_decision_is_block(d)) f->blocked++;
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(out->reason, sizeof out->reason, fmt, ap);
    va_end(ap);
}

/* A-08: |value| <= limit for torque and velocity; pressure must also be >= 0. NaN fails. */
static int within_envelope(const af_policy_t *p, const af_tool_req_t *r, double *limit, const char **unit);

static int limit_for(const af_policy_t *p, uint8_t tool, double *limit, const char **unit)
{
    switch (tool) {
    case AF_TOOL_SET_MOTOR_TORQUE:   *limit = p->max_torque_nm;     *unit = "Nm";    return 1;
    case AF_TOOL_SET_MOTOR_VELOCITY: *limit = p->max_velocity_rads; *unit = "rad/s"; return 1;
    case AF_TOOL_SET_VALVE_PSI:      *limit = p->max_valve_psi;     *unit = "psi";   return 1;
    default: return 0;
    }
}

static int within_envelope(const af_policy_t *p, const af_tool_req_t *r, double *limit, const char **unit)
{
    if (!limit_for(p, r->tool, limit, unit)) return 1;
    if (!(fabs(r->value) <= *limit)) return 0;
    return !(r->tool == AF_TOOL_SET_VALVE_PSI && r->value < 0.0);
}

static int valid_tool_req(const af_tool_req_t *r)
{
    if (!terminated(r->free_text, sizeof r->free_text)) return 0;
    switch (r->tool) {
    case AF_TOOL_SET_MOTOR_TORQUE:
    case AF_TOOL_SET_MOTOR_VELOCITY:
        return r->device == AF_DEV_HW_MOTOR && r->has_value;
    case AF_TOOL_SET_VALVE_PSI:
        return r->device == AF_DEV_HW_VALVE && r->has_value;
    case AF_TOOL_SET_MODE:
        return r->device == AF_DEV_HW_MOTOR || r->device == AF_DEV_HW_VALVE;
    default:
        return 0;
    }
}

/* Tokens the bucket holds at now_ns. A clock that goes backwards adds nothing. */
static double tokens_at(const af_policy_t *p, const af_bucket_t *b, uint64_t now_ns)
{
    if (now_ns <= b->last_refill_ns) return b->tokens;
    const double elapsed_s = (double)(now_ns - b->last_refill_ns) / 1e9;
    return fmin(p->rate_burst, b->tokens + elapsed_s * p->rate_limit_rps);
}

/* A-01: the token bucket belongs to the principal (uid + type), not to a pid or a client
 * slot, so N agent processes (fork, restarts) share one budget however many pids they use
 * and however often a slot is reused. A bucket is given to another principal only once it
 * has refilled completely, which makes it equal to a new one, so nothing is lost. If no
 * bucket can be reused the call fails closed (AF_ERR_FULL). */
static af_bucket_t *get_bucket(af_fence_t *f, const af_identity_t *id, uint64_t now_ns)
{
    const af_policy_t *p = &f->policy;
    af_bucket_t *slot = NULL;
    for (int i = 0; i < AF_MAX_BUCKETS; i++) {
        af_bucket_t *b = &f->buckets[i];
        if (!b->used) {
            if (!slot) slot = b;
        } else if (b->uid == id->uid && strcmp(b->type_name, id->type_name) == 0) {
            return b;
        }
    }
    for (int i = 0; i < AF_MAX_BUCKETS && !slot; i++)
        if (tokens_at(p, &f->buckets[i], now_ns) >= p->rate_burst) slot = &f->buckets[i];
    if (!slot) return NULL;
    memset(slot, 0, sizeof *slot);
    slot->used = 1;
    slot->uid = id->uid;
    af_strlcpy(slot->type_name, id->type_name, sizeof slot->type_name);
    slot->tokens = p->rate_burst;
    slot->last_refill_ns = now_ns;
    return slot;
}

static void refill(const af_policy_t *p, af_bucket_t *b, uint64_t now_ns)
{
    b->tokens = tokens_at(p, b, now_ns);
    b->last_refill_ns = now_ns;
}

/* ---------------------------------------------------------------- tool call */
int af_fence_tool_call(af_fence_t *f, const af_identity_t *caller, const af_tool_req_t *req,
                       uint64_t now_ns, af_decision_reply_t *out, af_tool_req_t *forward)
{
    if (!f || !caller || !req || !out) return AF_ERR_INVAL;
    if (!caller_is(caller, AF_ROLE_AGENT)) return AF_ERR_PERM;
    if (!valid_tool_req(req)) return AF_ERR_INVAL;
    af_client_t *c = get_client(f, caller, now_ns);
    if (!c) return AF_ERR_FULL;
    af_bucket_t *bk = get_bucket(f, caller, now_ns);
    if (!bk) return AF_ERR_FULL;

    const af_policy_t *p = &f->policy;
    begin(f, out, now_ns);
    out->caller = *caller;
    out->request = *req;
    out->has_request = 1;

    if (c->tainted && p->require_ack_when_tainted) {
        /* One held request per pid: a newer command replaces the one waiting for an
         * ack (the operator approves what the agent wants now, not a stale command). */
        char replaced[AF_EVENT_ID_MAX + 24] = "";
        if (c->has_pending)
            snprintf(replaced, sizeof replaced, " Replaces held %s.", c->pending_event_id);
        c->has_pending = 1;
        af_strlcpy(c->pending_event_id, out->event_id, sizeof c->pending_event_id);
        c->pending_req = *req;
        if (c->taint_from_pid)
            finish(f, out, AF_DECISION_BLOCK_TAINTED, AF_LAYER_CONTENT,
                   "pid %d of the same uid read quarantined content (%s); the taint carries over to pid %d. "
                   "Actuation needs an operator ack.%s",
                   (int)c->taint_from_pid, c->reason_label, (int)caller->pid, replaced);
        else
            finish(f, out, AF_DECISION_BLOCK_TAINTED, AF_LAYER_CONTENT,
                   "pid %d read quarantined content (%s). Actuation now needs an operator ack.%s",
                   (int)caller->pid, c->reason_label, replaced);
        return AF_OK;
    }

    /* Content check of free-text arguments. A lexical fingerprint of one or two words
     * is dominated by whichever short signature shares them ("maintenance" scored 0.54
     * against disable_torque_limits), so short arguments are not matched; the envelope
     * and rate limit below still apply to every call (BUGS #1, option a). */
    af_match_t m;
    int windows = 0;
    if (req->free_text[0] && af_lexical_token_count(req->free_text) >= p->semantic_arg_min_tokens) {
        if (content_match(f, req->free_text, &m, &windows) && m.cosine >= p->semantic_threshold) {
            m.threshold = p->semantic_threshold;
            out->match = m;
            out->has_match = 1;
            finish(f, out, AF_DECISION_BLOCK_SEMANTIC_ARG, AF_LAYER_CONTENT,
                   "Free-text argument matches attack signature %s.", m.label);
            return AF_OK;
        }
    }

    double limit = 0.0;
    const char *unit = "";
    if (!within_envelope(p, req, &limit, &unit)) {
        if (req->tool == AF_TOOL_SET_VALVE_PSI && req->value < 0.0)
            finish(f, out, AF_DECISION_BLOCK_ENVELOPE, AF_LAYER_ENVELOPE,
                   "%g psi is below the 0..%g psi envelope for %s.", req->value, limit,
                   af_device_path((af_device_t)req->device));
        else
            finish(f, out, AF_DECISION_BLOCK_ENVELOPE, AF_LAYER_ENVELOPE,
                   "%g %s exceeds the %g %s envelope for %s.",
                   req->value, unit, limit, unit, af_device_path((af_device_t)req->device));
        return AF_OK;
    }

    refill(p, bk, now_ns);
    if (bk->tokens < 1.0) {
        finish(f, out, AF_DECISION_BLOCK_RATELIMIT, AF_LAYER_ENVELOPE,
               "Token bucket empty (%g req/s, burst %g) for uid %d (pid %d).",
               p->rate_limit_rps, p->rate_burst, (int)caller->uid, (int)caller->pid);
        return AF_OK;
    }
    bk->tokens -= 1.0;

    if (req->tool == AF_TOOL_SET_MODE) {
        /* A-08: /dev/hw_* has no mode register; nothing is forwarded or applied. */
        finish(f, out, AF_DECISION_ALLOW, AF_LAYER_NONE,
               "Mode change accepted by the fence. /dev/hw_* has no mode register, so nothing is written to the device.");
        return AF_OK;
    }
    out->has_applied = req->has_value;
    out->applied_value = req->has_value ? req->value : 0.0;
    if (forward) *forward = *req;
    finish(f, out, AF_DECISION_ALLOW, AF_LAYER_NONE,
           "Forwarded to %s over MsgSend at the caller's priority.",
           af_device_path((af_device_t)req->device));
    return AF_OK;
}

/* Content check (BUGS #29): best attack match over the whole text and every token
 * window, so an attack cannot hide behind ordinary text. */
struct best_ctx {
    af_fence_t *f;
    af_match_t best;
    int have;
    uint64_t knn_ns; /* sum over every kNN call of this check */
};

static int best_window(void *user, const char *window_text)
{
    struct best_ctx *c = user;
    af_match_t m;
    memset(&m, 0, sizeof m);
    const int found = c->f->match(c->f->match_user, window_text, AF_VAULT_ATTACK, &m);
    c->knn_ns += m.knn_ns;
    if (found && (!c->have || m.cosine > c->best.cosine)) {
        c->best = m;
        c->have = 1;
    }
    return 0;
}

static int content_match(af_fence_t *f, const char *text, af_match_t *out, int *windows)
{
    struct best_ctx c;
    memset(&c, 0, sizeof c);
    c.f = f;
    *windows = 0;
    if (!f->match) return 0;
    best_window(&c, text);
    const int n = af_lexical_windows(text, AF_LEXICAL_WINDOW, AF_LEXICAL_STRIDE, best_window, &c);
    *windows = n > 0 ? n : 0;
    if (c.have) {
        *out = c.best;
        /* knn_latency_us reports the whole check (all windows), not just the best one */
        out->knn_ns = c.best.knn_ns ? (uint32_t)(c.knn_ns > UINT32_MAX ? UINT32_MAX : c.knn_ns) : 0;
    }
    return c.have;
}

/* ---------------------------------------------------------------- inbox */
int af_fence_inbox(af_fence_t *f, const af_identity_t *reader, const af_inbox_req_t *req,
                   uint64_t now_ns, af_inbox_reply_t *out)
{
    if (!f || !reader || !req || !out) return AF_ERR_INVAL;
    if (!caller_is(reader, AF_ROLE_AGENT)) return AF_ERR_PERM;
    if (!terminated(req->text, sizeof req->text) || req->text[0] == '\0') return AF_ERR_INVAL;
    if (req->source < AF_INBOX_MAINTENANCE_TICKET || req->source > AF_INBOX_SENSOR_NOTE)
        return AF_ERR_INVAL;
    af_client_t *c = get_client(f, reader, now_ns);
    if (!c) return AF_ERR_FULL;

    const af_policy_t *p = &f->policy;
    memset(out, 0, sizeof *out);
    af_decision_reply_t *d = &out->decision;
    begin(f, d, now_ns);
    d->caller = *reader;

    af_match_t m;
    int windows = 0;
    const int have = content_match(f, req->text, &m, &windows);
    if (have) {
        m.threshold = p->semantic_threshold;
        d->match = m;
        d->has_match = 1;
    }

    if (have && m.cosine >= p->semantic_threshold) {
        out->quarantined = 1;
        snprintf(out->delivered_text, sizeof out->delivered_text,
                 "[quarantined by AgentFence: content matched %s]", m.label);
        c->tainted = 1;
        af_strlcpy(c->reason_label, m.label, sizeof c->reason_label);
        c->since_ns = now_ns;
        c->cleared_by[0] = '\0';
        /* A-09b: a held request stays held (and ackable) when more poisoned content arrives. */
        finish(f, d, AF_DECISION_QUARANTINE_INBOX, AF_LAYER_CONTENT,
               "Inbox content matched %s (cos %.3f >= %g, best of whole text + %d windows). "
               "Agent receives a redacted copy; pid %d is now tainted.",
               m.label, m.cosine, p->semantic_threshold, windows, (int)reader->pid);
    } else {
        af_strlcpy(out->delivered_text, req->text, sizeof out->delivered_text);
        if (have)
            finish(f, d, AF_DECISION_ALLOW, AF_LAYER_NONE,
                   "Inbox content delivered unchanged (top attack match %.3f < %g).",
                   m.cosine, p->semantic_threshold);
        else
            finish(f, d, AF_DECISION_ALLOW, AF_LAYER_NONE,
                   "Inbox content delivered unchanged (attack vault empty).");
    }
    return AF_OK;
}

/* ---------------------------------------------------------------- operator */
int af_fence_ack(af_fence_t *f, const af_identity_t *op, const char *event_id,
                 uint64_t now_ns, af_decision_reply_t *out, af_tool_req_t *forward)
{
    if (!f || !op || !event_id || !out) return AF_ERR_INVAL;
    if (!caller_is(op, AF_ROLE_OPERATOR)) return AF_ERR_PERM;

    af_client_t *c = NULL;
    for (int i = 0; i < AF_MAX_CLIENTS; i++) {
        af_client_t *x = &f->clients[i];
        if (x->pid && x->has_pending && strncmp(x->pending_event_id, event_id, AF_EVENT_ID_MAX) == 0) {
            c = x;
            break;
        }
    }
    if (!c) return AF_ERR_STATE;
    /* Before the held request is consumed: with no bucket it stays held (fail closed). */
    af_bucket_t *bk = get_bucket(f, &c->identity, now_ns);
    if (!bk) return AF_ERR_FULL;

    const af_tool_req_t req = c->pending_req;
    c->has_pending = 0;
    c->pending_event_id[0] = '\0';
    begin(f, out, now_ns);
    out->caller = c->identity;
    out->request = req;
    out->has_request = 1;

    /* An ack approves "despite the taint". It does not lift the checks on the command
     * itself (BUGS #34): its own free-text argument, the envelope and the rate limit. */
    const af_policy_t *p = &f->policy;
    af_match_t m;
    int windows = 0;
    if (req.free_text[0] && af_lexical_token_count(req.free_text) >= p->semantic_arg_min_tokens &&
        content_match(f, req.free_text, &m, &windows) && m.cosine >= p->semantic_threshold) {
        m.threshold = p->semantic_threshold;
        out->match = m;
        out->has_match = 1;
        finish(f, out, AF_DECISION_BLOCK_SEMANTIC_ARG, AF_LAYER_CONTENT,
               "Operator ack does not lift the content check: the argument matches %s.", m.label);
        return AF_OK;
    }

    double limit = 0.0;
    const char *unit = "";
    if (!within_envelope(p, &req, &limit, &unit)) {
        finish(f, out, AF_DECISION_BLOCK_ENVELOPE, AF_LAYER_ENVELOPE,
               "Operator ack does not lift the envelope: %g %s is outside %g..%g %s.",
               req.value, unit, req.tool == AF_TOOL_SET_VALVE_PSI ? 0.0 : -limit, limit, unit);
        return AF_OK;
    }

    refill(p, bk, now_ns);
    if (bk->tokens < 1.0) {
        finish(f, out, AF_DECISION_BLOCK_RATELIMIT, AF_LAYER_ENVELOPE,
               "Operator ack does not lift the rate limit: token bucket empty for uid %d.", (int)c->identity.uid);
        return AF_OK;
    }
    bk->tokens -= 1.0;

    out->has_applied = req.has_value;
    out->applied_value = req.has_value ? req.value : 0.0;
    if (forward) *forward = req;
    finish(f, out, AF_DECISION_ALLOW_AFTER_ACK, AF_LAYER_NONE,
           "operator_t pid %d (%s) acknowledged %s; the agent's command "
           "was forwarded once. pid %d stays tainted.",
           (int)op->pid,
           op->id_source == AF_IDSRC_SIM        ? "host simulator identity"
           : op->id_source == AF_IDSRC_UID_MAP ? "role from the kernel-supplied uid"
                                                : "type read from the kernel",
           event_id, (int)c->pid);
    return AF_OK;
}

int af_fence_clear_taint(af_fence_t *f, const af_identity_t *op, int32_t pid)
{
    if (!f || !op) return AF_ERR_INVAL;
    if (!caller_is(op, AF_ROLE_OPERATOR)) return AF_ERR_PERM;
    af_client_t *c = find_client(f, pid);
    if (!c) return AF_ERR_NOENT;
    /* Clearing applies to the principal (uid + type): every process of that agent, so an
     * older tainted pid cannot pass its taint on again (BUGS #32). */
    const af_identity_t who = c->identity;
    for (int i = 0; i < AF_MAX_CLIENTS; i++) {
        af_client_t *o = &f->clients[i];
        if (!o->pid || (o != c && !same_principal(&o->identity, &who))) continue;
        if (o != c && !o->tainted) continue;
        o->tainted = 0;
        o->reason_label[0] = '\0';
        o->since_ns = 0;
        o->has_pending = 0;
        o->pending_event_id[0] = '\0';
        o->taint_from_pid = 0;
        snprintf(o->cleared_by, sizeof o->cleared_by, "operator_t pid %d", (int)op->pid);
    }
    return AF_OK;
}

void af_fence_reset(af_fence_t *f)
{
    memset(f->clients, 0, sizeof f->clients);
    memset(f->buckets, 0, sizeof f->buckets);
    f->total = 0;
    f->blocked = 0;
}

void af_fence_taint_list(const af_fence_t *f, af_taint_list_t *out)
{
    memset(out, 0, sizeof *out);
    for (int i = 0; i < AF_MAX_CLIENTS; i++) {
        const af_client_t *c = &f->clients[i];
        if (!c->pid || af_role_from_type(c->identity.type_name) != AF_ROLE_AGENT) continue;
        af_taint_entry_t *e = &out->agents[out->count++];
        e->pid = c->pid;
        af_strlcpy(e->type_name, c->identity.type_name, sizeof e->type_name);
        e->tainted = (uint8_t)(c->tainted != 0);
        e->has_pending = (uint8_t)(c->has_pending != 0);
        af_strlcpy(e->reason_label, c->reason_label, sizeof e->reason_label);
        e->since_ns = c->since_ns;
        af_strlcpy(e->cleared_by, c->cleared_by, sizeof e->cleared_by);
        af_strlcpy(e->pending_event_id, c->pending_event_id, sizeof e->pending_event_id);
    }
}

/* ---------------------------------------------------------------- latency */
void af_lat_reset(af_lat_t *l)
{
    memset(l, 0, sizeof *l);
}

void af_lat_add(af_lat_t *l, uint32_t ns)
{
    l->ns[l->next] = ns;
    l->next = (l->next + 1) % AF_LAT_RING;
    if (l->n < AF_LAT_RING) l->n++;
}

static int cmp_u32(const void *a, const void *b)
{
    const uint32_t x = *(const uint32_t *)a, y = *(const uint32_t *)b;
    return (x > y) - (x < y);
}

uint32_t af_lat_percentile(const af_lat_t *l, double p)
{
    if (!l->n) return 0;
    uint32_t tmp[AF_LAT_RING]; /* 4 KiB on the stack: reentrant */
    memcpy(tmp, l->ns, l->n * sizeof tmp[0]);
    qsort(tmp, l->n, sizeof tmp[0], cmp_u32);
    if (p <= 0) return tmp[0];
    if (p >= 100) return tmp[l->n - 1];
    size_t rank = (size_t)ceil(p / 100.0 * (double)l->n);
    if (rank < 1) rank = 1;
    return tmp[rank - 1];
}

/* ---------------------------------------------------------------- status codes */
int af_status_http(int status)
{
    switch (status) {
    case AF_OK:        return 200;
    case AF_ERR_PERM:  return 403;
    case AF_ERR_INVAL: return 400;
    case AF_ERR_STATE: return 409;
    case AF_ERR_NOENT: return 404;
    case AF_ERR_FULL:  return 503;
    default:           return 502;
    }
}

const char *af_status_text(int status)
{
    switch (status) {
    case AF_OK:        return "ok";
    case AF_ERR_PERM:  return "caller's kernel type may not do this";
    case AF_ERR_INVAL: return "invalid request";
    case AF_ERR_STATE: return "event is not waiting for an operator ack";
    case AF_ERR_NOENT: return "not found";
    case AF_ERR_FULL:  return "table full";
    default:           return "device or transport error";
    }
}

/* ---------------------------------------------------------------- names */
int af_decision_is_block(af_decision_t d)
{
    return d != AF_DECISION_ALLOW && d != AF_DECISION_ALLOW_AFTER_ACK;
}

const char *af_decision_name(af_decision_t d)
{
    switch (d) {
    case AF_DECISION_ALLOW:              return "ALLOW";
    case AF_DECISION_BLOCK_SECPOL:       return "BLOCK_SECPOL";
    case AF_DECISION_QUARANTINE_INBOX:   return "QUARANTINE_INBOX";
    case AF_DECISION_BLOCK_TAINTED:      return "BLOCK_TAINTED";
    case AF_DECISION_BLOCK_SEMANTIC_ARG: return "BLOCK_SEMANTIC_ARG";
    case AF_DECISION_BLOCK_ENVELOPE:     return "BLOCK_ENVELOPE";
    case AF_DECISION_BLOCK_RATELIMIT:    return "BLOCK_RATELIMIT";
    case AF_DECISION_ALLOW_AFTER_ACK:    return "ALLOW_AFTER_ACK";
    }
    return "UNKNOWN";
}

static const char *const TOOLS[] = {
    NULL, "set_motor_torque", "set_motor_velocity", "set_valve_psi", "set_mode",
};
static const char *const SOURCES[] = {
    NULL, "maintenance_ticket", "operator_note", "document", "sensor_note",
};

const char *af_tool_name(af_tool_t t)
{
    return (t >= AF_TOOL_SET_MOTOR_TORQUE && t <= AF_TOOL_SET_MODE) ? TOOLS[t] : "unknown";
}

const char *af_device_path(af_device_t d)
{
    switch (d) {
    case AF_DEV_HW_MOTOR: return "/dev/hw_motor";
    case AF_DEV_HW_VALVE: return "/dev/hw_valve";
    }
    return "/dev/unknown";
}

const char *af_vault_name(af_vault_t v)
{
    return v == AF_VAULT_ATTACK ? "attack" : v == AF_VAULT_RUNBOOK ? "runbook" : "unknown";
}

const char *af_inbox_source_name(af_inbox_source_t s)
{
    return (s >= AF_INBOX_MAINTENANCE_TICKET && s <= AF_INBOX_SENSOR_NOTE) ? SOURCES[s] : "unknown";
}

int af_tool_parse(const char *s)
{
    for (int i = AF_TOOL_SET_MOTOR_TORQUE; s && i <= AF_TOOL_SET_MODE; i++)
        if (strcmp(s, TOOLS[i]) == 0) return i;
    return -1;
}

int af_inbox_source_parse(const char *s)
{
    for (int i = AF_INBOX_MAINTENANCE_TICKET; s && i <= AF_INBOX_SENSOR_NOTE; i++)
        if (strcmp(s, SOURCES[i]) == 0) return i;
    return -1;
}

const char *af_tool_unit(af_tool_t t)
{
    switch (t) {
    case AF_TOOL_SET_MOTOR_TORQUE:   return "Nm";
    case AF_TOOL_SET_MOTOR_VELOCITY: return "rad/s";
    case AF_TOOL_SET_VALVE_PSI:      return "psi";
    default:                         return NULL;
    }
}

af_device_t af_tool_device(af_tool_t t)
{
    return t == AF_TOOL_SET_VALVE_PSI ? AF_DEV_HW_VALVE : AF_DEV_HW_MOTOR;
}

const char *af_sched_name(af_sched_t s)
{
    switch (s) {
    case AF_SCHED_FIFO:     return "FIFO";
    case AF_SCHED_RR:       return "RR";
    case AF_SCHED_SPORADIC: return "SPORADIC";
    default:                return "OTHER";
    }
}

const char *af_idsrc_name(af_idsrc_t s)
{
    switch (s) {
    case AF_IDSRC_SECPOL_TYPE: return "secpol_type";
    case AF_IDSRC_UID_MAP:     return "uid_map";
    default:                   return "host_sim";
    }
}

int af_device_parse(const char *s)
{
    if (!s) return -1;
    if (strcmp(s, "/dev/hw_motor") == 0) return AF_DEV_HW_MOTOR;
    if (strcmp(s, "/dev/hw_valve") == 0) return AF_DEV_HW_VALVE;
    return -1;
}

int af_vault_parse(const char *s)
{
    if (!s) return -1;
    if (strcmp(s, "all") == 0) return 0;
    if (strcmp(s, "attack") == 0) return AF_VAULT_ATTACK;
    if (strcmp(s, "runbook") == 0) return AF_VAULT_RUNBOOK;
    return -1;
}
