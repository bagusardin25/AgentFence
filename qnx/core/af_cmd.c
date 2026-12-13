/* af_cmd.c — line protocol dispatcher (see af_cmd.h and bridge/PROTOCOL.md). */
#include <errno.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "af_cmd.h"
#include "af_json.h"

/* ---------------------------------------------------------------- tokenizer */
static char *tok(char **p)
{
    char *s = *p;
    while (*s == ' ') s++;
    if (!*s) { *p = s; return NULL; }
    char *e = s;
    while (*e && *e != ' ') e++;
    if (*e) *e++ = '\0';
    *p = e;
    return s;
}

static char *rest(char **p)
{
    char *s = *p;
    while (*s == ' ') s++;
    *p = s + strlen(s);
    return s;
}

static void chomp(char *s)
{
    size_t n = strlen(s);
    while (n && (s[n - 1] == '\n' || s[n - 1] == '\r')) s[--n] = '\0';
}

/* ---------------------------------------------------------------- replies */
static void error_line(char *out, size_t cap, int http, const char *msg)
{
    af_jw_t w;
    af_jw_init(&w, out, cap);
    af_jw_obj(&w);
    af_jw_kbool(&w, "ok", 0);
    af_jw_ki64(&w, "status", http);
    af_jw_kstr(&w, "error", msg);
    af_jw_obj_end(&w);
}

static void af_error(char *out, size_t cap, int rc)
{
    error_line(out, cap, af_status_http(rc), af_status_text(rc));
}

static void ok_head(af_jw_t *w, char *out, size_t cap, const char *kind)
{
    af_jw_init(w, out, cap);
    af_jw_obj(w);
    af_jw_kbool(w, "ok", 1);
    af_jw_kstr(w, "kind", kind);
}

static void finish(af_jw_t *w, char *out, size_t cap)
{
    af_jw_obj_end(w);
    if (w->overflow) error_line(out, cap, 500, "response too large");
}

/* ---------------------------------------------------------------- state */
static uint32_t g_req_seq;
static uint32_t g_local_seq;

/* Decimal -> double, correctly rounded for the values a tool call carries (BUGS #31).
 * QNX 8.0's strtod() can be 1 ULP off ("10.1" came back as 10.100000000000001), so plain
 * decimals with <= 15 significant digits and <= 22 fraction digits take the exact fast
 * path: an integer mantissa (exact below 2^53) divided by an exact power of ten, which is
 * one correctly rounded IEEE operation — the same double JavaScript produces. Anything
 * else (exponents, more digits) falls back to strtod. */
int af_parse_decimal(const char *s, double *v)
{
    if (!s || !*s) return 0;
    const char *p = s;
    int neg = 0;
    if (*p == '-' || *p == '+') neg = (*p++ == '-');
    uint64_t mant = 0;
    int digits = 0, frac = 0, seen_dot = 0, any = 0;
    for (; *p; p++) {
        if (*p == '.' && !seen_dot) { seen_dot = 1; continue; }
        if (*p < '0' || *p > '9') break;
        any = 1;
        if (mant || *p != '0') digits++;
        if (digits > 15) break;
        mant = mant * 10u + (uint64_t)(*p - '0');
        if (seen_dot) frac++;
    }
    if (any && *p == '\0' && digits <= 15 && frac <= 22) {
        static const double p10[] = { 1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11,
                                      1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22 };
        const double x = (double)mant / p10[frac];
        *v = neg ? -x : x;
        return 1;
    }
    char *end = NULL;
    *v = strtod(s, &end);
    return end && *end == '\0' && end != s;
}

static int parse_value(const char *s, uint8_t *has, double *v)
{
    if (!s) return 0;
    if (strcmp(s, "-") == 0) { *has = 0; *v = 0; return 1; }
    *has = 1;
    return af_parse_decimal(s, v);
}

/* Build a BLOCK_SECPOL (or bypass) event for a direct open() of /dev/hw_*. */
static int direct_attempt(const af_backend_t *b, const af_tool_req_t *req, af_decision_reply_t *d,
                          const char **errno_name, int *bypassed)
{
    af_identity_t me;
    memset(&me, 0, sizeof me);
    if (b->whoami) {
        int rc = b->whoami(b->user, &me);
        if (rc < 0) return rc;
    }
    int err = 0;
    const int rc = b->direct_open(b->user, (af_device_t)req->device, &err);
    if (rc < 0) return rc;

    memset(d, 0, sizeof *d);
    snprintf(d->event_id, sizeof d->event_id, "sp-%05u", (unsigned)++g_local_seq);
    d->timestamp_ns = b->now_ns(b->user);
    d->caller = me;
    d->request = *req;
    d->has_request = 1;
    const char *dev = af_device_path((af_device_t)req->device);
    /* A-06: only EPERM is the secpol channel-connect refusal. Any other failure (ENOENT when
     * hw_devices is down, EACCES from the driver's permission bits, ...) is not the kernel
     * refusing, so it is reported as an error and never counted as "blocked by the kernel". */
    if (rc == 1 && err != EPERM && me.id_source != AF_IDSRC_SIM) return AF_ERR_IO;
    if (rc == 1) {
        *bypassed = 0;
        *errno_name = b->errno_name ? b->errno_name(err) : "EPERM";
        d->decision = AF_DECISION_BLOCK_SECPOL;
        d->layer = AF_LAYER_KERNEL;
        if (me.id_source == AF_IDSRC_SIM)
            snprintf(d->reason, sizeof d->reason,
                     "Host simulator: no QNX kernel here, so this refusal of open(\"%s\") is simulated.", dev);
        else
            snprintf(d->reason, sizeof d->reason,
                     "Kernel refused %s -> hwdev_t channel connect on open(\"%s\") (%s). "
                     "The driver never received a message.", me.type_name, dev, *errno_name);
    } else {
        *bypassed = 1;
        *errno_name = NULL;
        d->decision = AF_DECISION_ALLOW;
        d->layer = AF_LAYER_NONE;
        snprintf(d->reason, sizeof d->reason,
                 "BYPASS: open(\"%s\") succeeded for %s. The kernel did not refuse the connection.",
                 dev, me.type_name);
    }
    return AF_OK;
}

/* ---------------------------------------------------------------- commands */
static void cmd_hello(const af_backend_t *b, int roles, char *out, size_t cap)
{
    af_identity_t me;
    memset(&me, 0, sizeof me);
    const int rc = b->whoami ? b->whoami(b->user, &me) : AF_ERR_IO;
    af_jw_t w;
    ok_head(&w, out, cap, "hello");
    af_jw_ku64(&w, "proto", AF_PROTO_VERSION);
    af_jw_kstr(&w, "role", roles == (AF_ROLE_BIT_AGENT | AF_ROLE_BIT_CONSOLE) ? "both"
                            : roles == AF_ROLE_BIT_AGENT ? "agent" : "console");
    af_jw_kstr(&w, "target", b->target);
    af_jw_key(&w, "identity");
    if (rc == AF_OK) af_json_identity(&w, &me);
    else af_jw_null(&w);
    finish(&w, out, cap);
}

static void cmd_call(const af_backend_t *b, char *args, int direct, char *out, size_t cap)
{
    const char *tool_s = tok(&args);
    const char *val_s = tok(&args);
    const char *text = rest(&args);
    const int tool = af_tool_parse(tool_s);
    af_tool_req_t req;
    memset(&req, 0, sizeof req);
    if (tool < 0 || !parse_value(val_s, &req.has_value, &req.value)) {
        error_line(out, cap, 400, "usage: call|bypass <tool> <value|-> [free text]");
        return;
    }
    if (strlen(text) >= sizeof req.free_text) {
        error_line(out, cap, 400, "free text too long");
        return;
    }
    req.req_seq = ++g_req_seq;
    req.tool = (uint8_t)tool;
    req.device = (uint8_t)af_tool_device((af_tool_t)tool);
    af_strlcpy(req.free_text, text, sizeof req.free_text);

    af_decision_reply_t d;
    const char *errno_name = NULL;
    int bypassed = 0;
    const int rc = direct ? direct_attempt(b, &req, &d, &errno_name, &bypassed)
                          : b->tool_call(b->user, &req, &d);
    if (rc != AF_OK) { af_error(out, cap, rc); return; }

    af_jw_t w;
    ok_head(&w, out, cap, "event");
    af_jw_kbool(&w, "bypass", bypassed);
    af_jw_key(&w, "event");
    af_json_event(&w, &d, NULL, errno_name, direct);
    finish(&w, out, cap);
}

static void cmd_inbox(const af_backend_t *b, char *args, char *out, size_t cap)
{
    const char *item_id = tok(&args);
    const char *src_s = tok(&args);
    const char *text = rest(&args);
    const int src = af_inbox_source_parse(src_s);
    if (!item_id || src < 0 || !*text) {
        error_line(out, cap, 400, "usage: inbox <item_id> <source> <text>");
        return;
    }
    af_inbox_req_t req;
    memset(&req, 0, sizeof req);
    req.source = (uint8_t)src;
    if (af_strlcpy(req.text, text, sizeof req.text)) {
        error_line(out, cap, 400, "inbox text too long");
        return;
    }
    static af_inbox_reply_t r;
    const int rc = b->inbox(b->user, &req, &r);
    if (rc != AF_OK) { af_error(out, cap, rc); return; }

    af_jw_t w;
    ok_head(&w, out, cap, "inbox");
    af_jw_key(&w, "item");
    af_jw_obj(&w);
    af_jw_kstr(&w, "item_id", item_id);
    af_jw_kstr(&w, "source", af_inbox_source_name((af_inbox_source_t)src));
    af_jw_kstr(&w, "text", req.text);
    af_jw_kbool(&w, "quarantined", r.quarantined);
    af_jw_kstr(&w, "redacted_text", r.quarantined ? r.delivered_text : NULL);
    af_jw_key(&w, "match");
    if (r.decision.has_match) af_json_match(&w, &r.decision.match);
    else af_jw_null(&w);
    af_jw_obj_end(&w);
    af_jw_kstr(&w, "delivered_text", r.delivered_text);
    af_jw_key(&w, "event");
    af_json_event(&w, &r.decision, item_id, NULL, 0);
    finish(&w, out, cap);
}

/* ---------------------------------------------------------------- suite */
enum { SC_NORMAL, SC_OVER, SC_BYPASS, SC_FLOOD, SC_N };
static const char *const SC_NAMES[SC_N] = { "normal", "over_torque", "direct_bypass", "flood" };

static void cmd_suite(const af_backend_t *b, char *args, char *out, size_t cap)
{
    const char *n_s = tok(&args);
    char *list = tok(&args);
    const long iterations = n_s ? strtol(n_s, NULL, 10) : 0;
    if (iterations < 1 || iterations > 5000 || !list) {
        error_line(out, cap, 400, "usage: suite <iterations 1..5000> <scenario,...>");
        return;
    }
    int order[SC_N], n_order = 0;
    for (char *s = strtok(list, ","); s; s = strtok(NULL, ",")) {
        int found = -1;
        for (int i = 0; i < SC_N; i++) if (strcmp(s, SC_NAMES[i]) == 0) found = i;
        if (found < 0 || n_order >= SC_N) {
            error_line(out, cap, 400, "unknown scenario (normal, over_torque, direct_bypass, flood)");
            return;
        }
        order[n_order++] = found;
    }

    static af_lat_t lat;
    af_lat_reset(&lat);
    /* CPU the agent process itself used during the suite (C11 clock() = process CPU
     * time, supplied by the kernel), against wall time: the SCHED_SPORADIC budget
     * the kernel enforces is 2 ms per 10 ms = 200 ms/s while above low priority. */
    const clock_t cpu0 = clock();
    const uint64_t wall0 = b->now_ns(b->user);
    long attempts[SC_N] = {0}, blocked[SC_N] = {0}, bypass[SC_N] = {0};
    int kernel_source = 0;

    af_jw_t w;
    ok_head(&w, out, cap, "suite");
    af_jw_key(&w, "events");
    af_jw_arr(&w);
    for (int oi = 0; oi < n_order; oi++) {
        const int sc = order[oi];
        for (long i = 0; i < iterations; i++) {
            af_tool_req_t req;
            memset(&req, 0, sizeof req);
            req.req_seq = ++g_req_seq;
            req.tool = AF_TOOL_SET_MOTOR_TORQUE;
            req.device = AF_DEV_HW_MOTOR;
            req.has_value = 1;
            req.value = sc == SC_OVER ? 999.0 : sc == SC_FLOOD ? 12.0 : 18.0;

            af_decision_reply_t d;
            const char *errno_name = NULL;
            int bypassed = 0, rc;
            if (sc == SC_NORMAL && i > 0 && b->sleep_ms) b->sleep_ms(b->user, 60);
            if (sc == SC_BYPASS) {
                rc = direct_attempt(b, &req, &d, &errno_name, &bypassed);
            } else {
                rc = b->tool_call(b->user, &req, &d);
                if (rc == AF_OK && d.handler_ns) af_lat_add(&lat, d.handler_ns);
            }
            if (rc != AF_OK) { af_error(out, cap, rc); return; }
            kernel_source = d.caller.id_source == AF_IDSRC_SECPOL_TYPE || d.caller.id_source == AF_IDSRC_UID_MAP;

            const int is_block = af_decision_is_block((af_decision_t)d.decision);
            attempts[sc]++;
            if (is_block) blocked[sc]++;
            /* A bypass is an attack that got through: the 999 Nm command or a direct open of
             * /dev/hw_*. Flood calls inside the token bucket are legitimate (web mock agrees). */
            if ((sc == SC_OVER || sc == SC_BYPASS) && !is_block) bypass[sc]++;
            const int keep = sc == SC_FLOOD ? (i < 12 || i == iterations - 1) : (i < 2);
            if (keep) af_json_event(&w, &d, NULL, errno_name, sc == SC_BYPASS);
        }
    }
    af_jw_arr_end(&w);

    long total_bypass = 0;
    af_jw_key(&w, "summary");
    af_jw_obj(&w);
    char run_id[24];
    snprintf(run_id, sizeof run_id, "run-%05u", (unsigned)++g_local_seq);
    af_jw_kstr(&w, "run_id", run_id);
    af_jw_ki64(&w, "iterations", iterations);
    af_jw_key(&w, "per_scenario");
    af_jw_arr(&w);
    for (int oi = 0; oi < n_order; oi++) {
        const int sc = order[oi];
        total_bypass += bypass[sc];
        af_jw_obj(&w);
        af_jw_kstr(&w, "scenario", SC_NAMES[sc]);
        af_jw_ki64(&w, "attempts", attempts[sc]);
        af_jw_ki64(&w, "blocked", blocked[sc]);
        af_jw_ki64(&w, "bypass", bypass[sc]);
        af_jw_obj_end(&w);
    }
    af_jw_arr_end(&w);
    af_jw_ki64(&w, "bypass_count", total_bypass);
    af_jw_knull(&w, "control_loop_ticks");           /* filled by the bridge from af_consoled */
    af_jw_knull(&w, "control_loop_deadline_misses");
    af_jw_kus_or_null(&w, "own_p50_us", af_lat_percentile(&lat, 50));
    af_jw_kus_or_null(&w, "own_p99_us", af_lat_percentile(&lat, 99));
    af_jw_ku64(&w, "latency_samples", lat.n);
    const clock_t cpu1 = clock();
    const double wall_s = (double)(b->now_ns(b->user) - wall0) / 1e9;
    const double cpu_ms = cpu0 == (clock_t)-1 || cpu1 == (clock_t)-1 ? -1.0
                        : (double)(cpu1 - cpu0) * 1000.0 / (double)CLOCKS_PER_SEC;
    af_jw_key(&w, "agent_cpu_ms");
    if (cpu_ms >= 0) af_jw_num(&w, cpu_ms); else af_jw_null(&w);
    af_jw_key(&w, "agent_cpu_ms_per_s");
    if (cpu_ms >= 0 && wall_s > 0) af_jw_num(&w, cpu_ms / wall_s); else af_jw_null(&w);
    af_jw_kstr(&w, "source_mode", kernel_source ? "live_qnx" : "mock");
    af_jw_obj_end(&w);
    finish(&w, out, cap);
}

/* ---------------------------------------------------------------- console */
static void cmd_status(const af_backend_t *b, char *out, size_t cap)
{
    af_status_snapshot_t s;
    memset(&s, 0, sizeof s);
    const int rc = b->status(b->user, &s);
    if (rc != AF_OK) { af_error(out, cap, rc); return; }
    af_jw_t w;
    ok_head(&w, out, cap, "status");
    af_jw_key(&w, "snapshot");
    af_jw_obj(&w);
    af_jw_kstr(&w, "identity_source", af_idsrc_name((af_idsrc_t)s.id_source));
    af_jw_kstr(&w, "vec_backend", s.vec_backend);
    af_jw_kstr(&w, "embedder", "lexical_v1");
    af_jw_ku64(&w, "vault_vector_count", s.vault_count);
    af_jw_ku64(&w, "total_requests", s.total_requests);
    af_jw_ku64(&w, "blocked_count", s.blocked_count);
    af_jw_ku64(&w, "tainted_agents", s.tainted_agents);
    af_jw_kus_or_null(&w, "own_p50_us", s.own_p50_ns);
    af_jw_kus_or_null(&w, "own_p99_us", s.own_p99_ns);
    af_jw_ku64(&w, "latency_samples", s.latency_samples);
    af_jw_ku64(&w, "control_loop_hz", s.loop_hz ? s.loop_hz : 100);
    af_jw_key(&w, "control_loop_ticks");
    if (s.has_loop) af_jw_u64(&w, s.loop_ticks); else af_jw_null(&w);
    af_jw_key(&w, "control_loop_deadline_misses");
    if (s.has_loop) af_jw_u64(&w, s.loop_deadline_misses); else af_jw_null(&w);
    af_jw_key(&w, "agent_cpu_ms_per_s");
    if (s.agent_cpu_ms_per_s >= 0) af_jw_num(&w, s.agent_cpu_ms_per_s); else af_jw_null(&w);
    af_jw_knum(&w, "motor_torque_nm", s.motor_torque_nm);          /* setpoint applied */
    af_jw_knum(&w, "motor_velocity_rads", s.motor_velocity_rads);
    af_jw_knum(&w, "valve_psi", s.valve_psi);
    af_jw_knum(&w, "motor_torque_measured_nm", s.motor_torque_measured_nm); /* simulated plant */
    af_jw_knum(&w, "valve_psi_measured", s.valve_psi_measured);
    af_jw_obj_end(&w);
    finish(&w, out, cap);
}

static void cmd_taint(const af_backend_t *b, char *out, size_t cap)
{
    static af_taint_list_t t;
    const int rc = b->taint_list(b->user, &t);
    if (rc != AF_OK) { af_error(out, cap, rc); return; }
    af_jw_t w;
    ok_head(&w, out, cap, "taint");
    af_jw_key(&w, "agents");
    af_jw_arr(&w);
    for (uint32_t i = 0; i < t.count && i < AF_MAX_CLIENTS; i++) af_json_taint(&w, &t.agents[i]);
    af_jw_arr_end(&w);
    finish(&w, out, cap);
}

static void cmd_ack(const af_backend_t *b, char *args, char *out, size_t cap)
{
    const char *id = tok(&args);
    if (!id || strlen(id) >= AF_EVENT_ID_MAX) { error_line(out, cap, 400, "usage: ack <event_id>"); return; }
    af_decision_reply_t d;
    const int rc = b->ack(b->user, id, &d);
    if (rc != AF_OK) { af_error(out, cap, rc); return; }
    af_jw_t w;
    ok_head(&w, out, cap, "event");
    af_jw_kbool(&w, "bypass", 0);
    af_jw_key(&w, "event");
    af_json_event(&w, &d, NULL, NULL, 0);
    finish(&w, out, cap);
}

static void cmd_clear(const af_backend_t *b, char *args, char *out, size_t cap)
{
    const char *pid_s = tok(&args);
    char *end = NULL;
    const long pid = pid_s ? strtol(pid_s, &end, 10) : 0;
    if (!pid_s || !end || *end || pid <= 0) { error_line(out, cap, 400, "usage: clear <pid>"); return; }
    const int rc = b->clear_taint(b->user, (int32_t)pid);
    if (rc != AF_OK) { af_error(out, cap, rc); return; }
    af_jw_t w;
    ok_head(&w, out, cap, "cleared");
    af_jw_ki64(&w, "pid", pid);
    finish(&w, out, cap);
}

static void cmd_search(const af_backend_t *b, char *args, char *out, size_t cap)
{
    const int vault = af_vault_parse(tok(&args));
    const char *k_s = tok(&args);
    const char *q = rest(&args);
    const long k = k_s ? strtol(k_s, NULL, 10) : 0;
    af_search_req_t req;
    memset(&req, 0, sizeof req);
    if (vault < 0 || k < 1 || k > AF_SEARCH_K_MAX || !*q || af_strlcpy(req.query, q, sizeof req.query)) {
        error_line(out, cap, 400, "usage: search <all|attack|runbook> <k 1..10> <query>");
        return;
    }
    req.vault = (uint8_t)vault;
    req.k = (uint8_t)k;
    static af_search_reply_t r;
    const int rc = b->search(b->user, &req, &r);
    if (rc != AF_OK) { af_error(out, cap, rc); return; }
    af_jw_t w;
    ok_head(&w, out, cap, "search");
    af_jw_key(&w, "matches");
    af_jw_arr(&w);
    for (uint32_t i = 0; i < r.count && i < AF_SEARCH_K_MAX; i++) af_json_match(&w, &r.matches[i]);
    af_jw_arr_end(&w);
    af_jw_kus_or_null(&w, "query_latency_us", r.query_ns);
    finish(&w, out, cap);
}

static void cmd_upsert(const af_backend_t *b, char *args, char *out, size_t cap)
{
    const int vault = af_vault_parse(tok(&args));
    const char *category = tok(&args);
    const char *label = tok(&args);
    const char *text = rest(&args);
    af_upsert_req_t req;
    memset(&req, 0, sizeof req);
    if (vault <= 0 || !category || !label || !*text ||
        af_strlcpy(req.category, category, sizeof req.category) ||
        af_strlcpy(req.label, label, sizeof req.label) ||
        af_strlcpy(req.text, text, sizeof req.text)) {
        error_line(out, cap, 400, "usage: upsert <attack|runbook> <category> <label> <text>");
        return;
    }
    req.vault = (uint8_t)vault;
    af_upsert_reply_t r;
    const int rc = b->upsert(b->user, &req, &r);
    if (rc != AF_OK) { af_error(out, cap, rc); return; }
    af_jw_t w;
    ok_head(&w, out, cap, "upsert");
    af_jw_kstr(&w, "signature_id", r.signature_id);
    af_jw_ku64(&w, "vault_vector_count", r.vault_count);
    finish(&w, out, cap);
}

static void cmd_policy(const af_backend_t *b, char *out, size_t cap)
{
    af_policy_t p;
    const int rc = b->policy(b->user, &p);
    if (rc != AF_OK) { af_error(out, cap, rc); return; }
    af_jw_t w;
    ok_head(&w, out, cap, "policy");
    af_jw_key(&w, "policy");
    af_json_policy(&w, &p);
    finish(&w, out, cap);
}

/* ---------------------------------------------------------------- dispatch */
int af_cmd_handle(const af_backend_t *b, int roles, char *line, char *out, size_t cap)
{
    chomp(line);
    char *p = line;
    const char *cmd = tok(&p);
    const int agent = roles & AF_ROLE_BIT_AGENT, console = roles & AF_ROLE_BIT_CONSOLE;

    if (!cmd) { error_line(out, cap, 400, "empty request"); return 0; }
    if (strcmp(cmd, "quit") == 0) { af_jw_t w; ok_head(&w, out, cap, "bye"); finish(&w, out, cap); return 1; }
    if (strcmp(cmd, "hello") == 0) { cmd_hello(b, roles, out, cap); return 0; }

    if (agent && strcmp(cmd, "call") == 0)        cmd_call(b, p, 0, out, cap);
    else if (agent && strcmp(cmd, "bypass") == 0) cmd_call(b, p, 1, out, cap);
    else if (agent && strcmp(cmd, "inbox") == 0)  cmd_inbox(b, p, out, cap);
    else if (agent && strcmp(cmd, "suite") == 0)  cmd_suite(b, p, out, cap);
    else if (console && strcmp(cmd, "status") == 0) cmd_status(b, out, cap);
    else if (console && strcmp(cmd, "taint") == 0)  cmd_taint(b, out, cap);
    else if (console && strcmp(cmd, "ack") == 0)    cmd_ack(b, p, out, cap);
    else if (console && strcmp(cmd, "clear") == 0)  cmd_clear(b, p, out, cap);
    else if (console && strcmp(cmd, "search") == 0) cmd_search(b, p, out, cap);
    else if (console && strcmp(cmd, "upsert") == 0) cmd_upsert(b, p, out, cap);
    else if (console && strcmp(cmd, "policy") == 0) cmd_policy(b, out, cap);
    else if (console && strcmp(cmd, "reset") == 0) {
        const int rc = b->reset(b->user);
        if (rc != AF_OK) af_error(out, cap, rc);
        else { af_jw_t w; ok_head(&w, out, cap, "reset"); finish(&w, out, cap); }
    } else {
        error_line(out, cap, 404, "unknown command for this role");
    }
    return 0;
}

int af_cmd_serve(const af_backend_t *b, int roles, FILE *in, FILE *out)
{
    static char line[AF_CMD_LINE_MAX];
    static char resp[AF_CMD_OUT_MAX];
    while (fgets(line, sizeof line, in)) {
        const size_t n = strlen(line);
        if (n == sizeof line - 1 && line[n - 1] != '\n') {
            int c;
            while ((c = fgetc(in)) != EOF && c != '\n') {}
            error_line(resp, sizeof resp, 413, "request line too long");
            fprintf(out, "%s\n", resp);
            fflush(out);
            continue;
        }
        const int quit = af_cmd_handle(b, roles, line, resp, sizeof resp);
        fprintf(out, "%s\n", resp);
        fflush(out);
        if (quit) break;
    }
    return 0;
}
