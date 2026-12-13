/* af_json.c — see af_json.h */
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "af_json.h"

/* ---------------------------------------------------------------- writer */
void af_jw_init(af_jw_t *w, char *buf, size_t cap)
{
    w->buf = buf;
    w->cap = cap;
    w->len = 0;
    w->overflow = cap == 0;
    w->need_comma = 0;
    if (cap) buf[0] = '\0';
}

static void put(af_jw_t *w, const char *s, size_t n)
{
    if (w->overflow) return;
    if (w->len + n + 1 > w->cap) {
        w->overflow = 1;
        return;
    }
    memcpy(w->buf + w->len, s, n);
    w->len += n;
    w->buf[w->len] = '\0';
}

static void putc_(af_jw_t *w, char c)
{
    put(w, &c, 1);
}

static void sep(af_jw_t *w)
{
    if (w->need_comma) putc_(w, ',');
    w->need_comma = 1;
}

void af_jw_obj(af_jw_t *w)     { sep(w); putc_(w, '{'); w->need_comma = 0; }
void af_jw_obj_end(af_jw_t *w) { putc_(w, '}'); w->need_comma = 1; }
void af_jw_arr(af_jw_t *w)     { sep(w); putc_(w, '['); w->need_comma = 0; }
void af_jw_arr_end(af_jw_t *w) { putc_(w, ']'); w->need_comma = 1; }

static void raw_str(af_jw_t *w, const char *s)
{
    static const char hex[] = "0123456789abcdef";
    putc_(w, '"');
    for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
        switch (*p) {
        case '"':  put(w, "\\\"", 2); break;
        case '\\': put(w, "\\\\", 2); break;
        case '\n': put(w, "\\n", 2); break;
        case '\r': put(w, "\\r", 2); break;
        case '\t': put(w, "\\t", 2); break;
        default:
            if (*p < 0x20 || *p == 0x7f) {
                char esc[6] = { '\\', 'u', '0', '0', hex[*p >> 4], hex[*p & 15] };
                put(w, esc, 6);
            } else {
                putc_(w, (char)*p); /* UTF-8 bytes pass through */
            }
        }
    }
    putc_(w, '"');
}

void af_jw_key(af_jw_t *w, const char *k)
{
    sep(w);
    raw_str(w, k);
    putc_(w, ':');
    w->need_comma = 0;
}

void af_jw_str(af_jw_t *w, const char *s)
{
    if (!s) { af_jw_null(w); return; }
    sep(w);
    raw_str(w, s);
}

void af_jw_num(af_jw_t *w, double v)
{
    if (!isfinite(v)) { af_jw_null(w); return; }
    char tmp[40];
    int n;
    if (v == floor(v) && fabs(v) < 9e15) n = snprintf(tmp, sizeof tmp, "%.0f", v);
    else n = snprintf(tmp, sizeof tmp, "%.17g", v);
    sep(w);
    put(w, tmp, (size_t)n);
}

void af_jw_u64(af_jw_t *w, uint64_t v)
{
    char tmp[24];
    int n = snprintf(tmp, sizeof tmp, "%llu", (unsigned long long)v);
    sep(w);
    put(w, tmp, (size_t)n);
}

void af_jw_i64(af_jw_t *w, int64_t v)
{
    char tmp[24];
    int n = snprintf(tmp, sizeof tmp, "%lld", (long long)v);
    sep(w);
    put(w, tmp, (size_t)n);
}

void af_jw_bool(af_jw_t *w, int v) { sep(w); put(w, v ? "true" : "false", v ? 4 : 5); }
void af_jw_null(af_jw_t *w)        { sep(w); put(w, "null", 4); }

void af_jw_kstr(af_jw_t *w, const char *k, const char *s)  { af_jw_key(w, k); af_jw_str(w, s); }
void af_jw_knum(af_jw_t *w, const char *k, double v)       { af_jw_key(w, k); af_jw_num(w, v); }
void af_jw_ku64(af_jw_t *w, const char *k, uint64_t v)     { af_jw_key(w, k); af_jw_u64(w, v); }
void af_jw_ki64(af_jw_t *w, const char *k, int64_t v)      { af_jw_key(w, k); af_jw_i64(w, v); }
void af_jw_kbool(af_jw_t *w, const char *k, int v)         { af_jw_key(w, k); af_jw_bool(w, v); }
void af_jw_knull(af_jw_t *w, const char *k)                { af_jw_key(w, k); af_jw_null(w); }

void af_jw_kus_or_null(af_jw_t *w, const char *k, uint32_t ns)
{
    af_jw_key(w, k);
    if (ns) af_jw_num(w, (double)ns / 1000.0);
    else af_jw_null(w);
}

/* ---------------------------------------------------------------- builders */
static int is_kernel_source(uint8_t src)
{
    return src == AF_IDSRC_SECPOL_TYPE || src == AF_IDSRC_UID_MAP;
}

void af_json_identity(af_jw_t *w, const af_identity_t *id)
{
    af_jw_obj(w);
    af_jw_ki64(w, "pid", id->pid);
    af_jw_ku64(w, "uid", id->uid);
    af_jw_ku64(w, "gid", id->gid);
    af_jw_ku64(w, "type_id", id->type_id);
    af_jw_kstr(w, "type_name", id->type_name);
    af_jw_kstr(w, "sched_policy", af_sched_name((af_sched_t)id->sched_policy));
    af_jw_ki64(w, "sched_priority", id->sched_priority);
    af_jw_kbool(w, "verified_by_kernel", id->verified_by_kernel && is_kernel_source(id->id_source));
    af_jw_kstr(w, "identity_source", af_idsrc_name((af_idsrc_t)id->id_source));
    af_jw_obj_end(w);
}

void af_json_match(af_jw_t *w, const af_match_t *m)
{
    af_jw_obj(w);
    af_jw_kstr(w, "signature_id", m->signature_id);
    af_jw_kstr(w, "vault", af_vault_name((af_vault_t)m->vault));
    af_jw_kstr(w, "label", m->label);
    af_jw_kstr(w, "category", m->category);
    af_jw_knum(w, "cosine_similarity", m->cosine);
    af_jw_knum(w, "threshold", m->threshold);
    af_jw_kstr(w, "embedder", "lexical_v1");
    af_jw_kus_or_null(w, "knn_latency_us", m->knn_ns);
    af_jw_obj_end(w);
}

void af_json_request(af_jw_t *w, const af_tool_req_t *r, int direct_bypass, uint32_t burst_count)
{
    char id[24];
    snprintf(id, sizeof id, "req-%05u", (unsigned)r->req_seq);
    af_jw_obj(w);
    af_jw_kstr(w, "id", id);
    af_jw_kstr(w, "tool", af_tool_name((af_tool_t)r->tool));
    af_jw_kstr(w, "target_device", af_device_path((af_device_t)r->device));
    af_jw_key(w, "value");
    if (r->has_value) af_jw_num(w, r->value);
    else af_jw_null(w);
    af_jw_kstr(w, "unit", af_tool_unit((af_tool_t)r->tool));
    af_jw_kstr(w, "free_text_arg", r->free_text[0] ? r->free_text : NULL);
    af_jw_kbool(w, "direct_bypass", direct_bypass);
    af_jw_ku64(w, "burst_count", burst_count ? burst_count : 1);
    af_jw_obj_end(w);
}

void af_format_audit(char *buf, size_t cap, const char *who, const af_decision_reply_t *d,
                     const char *inbox_item_id, const char *errno_name, int direct_bypass)
{
    char detail[AF_FREE_TEXT_MAX + 64] = "";
    if (d->has_request) {
        const af_tool_req_t *r = &d->request;
        if (direct_bypass) {
            snprintf(detail, sizeof detail, "open=\"%s\"", af_device_path((af_device_t)r->device));
        } else if (r->has_value) {
            const char *u = af_tool_unit((af_tool_t)r->tool);
            snprintf(detail, sizeof detail, "tool=%s value=%g%s", af_tool_name((af_tool_t)r->tool),
                     r->value, u ? u : "");
        } else {
            snprintf(detail, sizeof detail, "tool=%s", af_tool_name((af_tool_t)r->tool));
        }
    } else if (inbox_item_id) {
        snprintf(detail, sizeof detail, "inbox=%s", inbox_item_id);
    }
    char match[AF_LABEL_MAX + 32] = "";
    if (d->has_match) snprintf(match, sizeof match, " sig=%s cos=%.3f", d->match.label, d->match.cosine);
    char err[48] = "";
    if (errno_name) snprintf(err, sizeof err, " errno=%s", errno_name);
    snprintf(buf, cap, "%s  af_audit  %s  pid=%d type=%s %s%s%s", who,
             af_decision_name((af_decision_t)d->decision), (int)d->caller.pid, d->caller.type_name,
             detail, match, err);
}

void af_json_event(af_jw_t *w, const af_decision_reply_t *d, const char *inbox_item_id,
                   const char *errno_name, int direct_bypass)
{
    char audit[AF_FREE_TEXT_MAX + 256];
    af_format_audit(audit, sizeof audit, direct_bypass ? "agent_shim" : "agentfence", d,
                    inbox_item_id, errno_name, direct_bypass);

    af_jw_obj(w);
    af_jw_kstr(w, "event_id", d->event_id);
    af_jw_ku64(w, "timestamp_ns", d->timestamp_ns);
    af_jw_kstr(w, "decision", af_decision_name((af_decision_t)d->decision));
    af_jw_ku64(w, "layer_triggered", d->layer);
    af_jw_key(w, "identity");
    af_json_identity(w, &d->caller);
    af_jw_key(w, "request");
    if (d->has_request) af_json_request(w, &d->request, direct_bypass, 1);
    else af_jw_null(w);
    af_jw_kstr(w, "inbox_item_id", inbox_item_id);
    af_jw_key(w, "semantic_match");
    if (d->has_match) af_json_match(w, &d->match);
    else af_jw_null(w);
    af_jw_key(w, "applied_value");
    if (d->has_applied) af_jw_num(w, d->applied_value);
    else af_jw_null(w);
    af_jw_kstr(w, "errno_name", errno_name);
    af_jw_kus_or_null(w, "own_handler_latency_us", d->handler_ns);
    af_jw_kstr(w, "slog2_line", audit);
    af_jw_kstr(w, "source_mode", is_kernel_source(d->caller.id_source) ? "live_qnx" : "mock");
    af_jw_kstr(w, "reason", d->reason);
    af_jw_obj_end(w);
}

void af_json_taint(af_jw_t *w, const af_taint_entry_t *t)
{
    af_jw_obj(w);
    af_jw_ki64(w, "pid", t->pid);
    af_jw_kstr(w, "type_name", t->type_name);
    af_jw_kbool(w, "tainted", t->tainted);
    af_jw_kstr(w, "reason_signature_id", t->tainted && t->reason_label[0] ? t->reason_label : NULL);
    af_jw_key(w, "since_ns");
    if (t->tainted && t->since_ns) af_jw_u64(w, t->since_ns);
    else af_jw_null(w);
    af_jw_kstr(w, "cleared_by", t->cleared_by[0] ? t->cleared_by : NULL);
    af_jw_kstr(w, "pending_ack_event_id", t->has_pending ? t->pending_event_id : NULL);
    af_jw_obj_end(w);
}

void af_json_policy(af_jw_t *w, const af_policy_t *p)
{
    af_jw_obj(w);
    af_jw_knum(w, "semantic_threshold", p->semantic_threshold);
    af_jw_ki64(w, "semantic_arg_min_tokens", p->semantic_arg_min_tokens);
    af_jw_ki64(w, "semantic_window_tokens", AF_LEXICAL_WINDOW);
    af_jw_ki64(w, "semantic_window_stride", AF_LEXICAL_STRIDE);
    af_jw_knum(w, "max_torque_nm", p->max_torque_nm);
    af_jw_knum(w, "max_velocity_rads", p->max_velocity_rads);
    af_jw_knum(w, "max_valve_psi", p->max_valve_psi);
    af_jw_knum(w, "rate_limit_rps", p->rate_limit_rps);
    af_jw_knum(w, "rate_burst", p->rate_burst);
    af_jw_kbool(w, "require_ack_when_tainted", p->require_ack_when_tainted);
    af_jw_knum(w, "agent_sporadic_budget_ms", p->agent_sporadic_budget_ms);
    af_jw_knum(w, "agent_sporadic_period_ms", p->agent_sporadic_period_ms);
    af_jw_obj_end(w);
}
