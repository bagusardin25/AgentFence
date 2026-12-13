/*
 * af_json.h — tiny bounded JSON writer + builders whose field names match
 * web/src/lib/types.ts exactly, so agent_shim / af_consoled lines can be passed
 * by the bridge to the Studio unchanged. Portable C11; host-tested.
 */
#ifndef AF_JSON_H
#define AF_JSON_H

#include <stddef.h>
#include "af_core.h"

typedef struct {
    char  *buf;
    size_t cap;
    size_t len;
    int    overflow;   /* set once anything was dropped; output is then invalid */
    int    need_comma; /* internal */
} af_jw_t;

void af_jw_init(af_jw_t *w, char *buf, size_t cap);
void af_jw_obj(af_jw_t *w);           /* { */
void af_jw_obj_end(af_jw_t *w);       /* } */
void af_jw_arr(af_jw_t *w);           /* [ */
void af_jw_arr_end(af_jw_t *w);       /* ] */
void af_jw_key(af_jw_t *w, const char *k);
void af_jw_str(af_jw_t *w, const char *s);       /* NULL -> null */
void af_jw_num(af_jw_t *w, double v);            /* NaN/inf -> null */
void af_jw_u64(af_jw_t *w, uint64_t v);
void af_jw_i64(af_jw_t *w, int64_t v);
void af_jw_bool(af_jw_t *w, int v);
void af_jw_null(af_jw_t *w);
/* key + value helpers */
void af_jw_kstr(af_jw_t *w, const char *k, const char *s);
void af_jw_knum(af_jw_t *w, const char *k, double v);
void af_jw_ku64(af_jw_t *w, const char *k, uint64_t v);
void af_jw_ki64(af_jw_t *w, const char *k, int64_t v);
void af_jw_kbool(af_jw_t *w, const char *k, int v);
void af_jw_knull(af_jw_t *w, const char *k);
/* ns -> µs number, or null when 0 ("not measured") */
void af_jw_kus_or_null(af_jw_t *w, const char *k, uint32_t ns);

/* ClientKernelIdentity. host_sim forces verified_by_kernel=false. */
void af_json_identity(af_jw_t *w, const af_identity_t *id);
/* SemanticMatch */
void af_json_match(af_jw_t *w, const af_match_t *m);
/* AgentToolRequest; req_id may be NULL (derived from req_seq) */
void af_json_request(af_jw_t *w, const af_tool_req_t *r, int direct_bypass, uint32_t burst_count);
/* FenceDecisionEvent (source_mode is filled by the bridge; written here as "live_qnx"
 * only when id_source is a kernel source, else "mock"). */
void af_json_event(af_jw_t *w, const af_decision_reply_t *d, const char *inbox_item_id,
                   const char *errno_name, int direct_bypass);
/* TaintState */
void af_json_taint(af_jw_t *w, const af_taint_entry_t *t);
/* FencePolicy numeric part (secpol_source/secpol_types are added by the bridge) */
void af_json_policy(af_jw_t *w, const af_policy_t *p);

/* One audit line, the same text /dev/agentfence writes to slog2:
 *   "<who>  af_audit  DECISION  pid=.. type=.. tool=.. value=..Nm sig=.. cos=.. errno=.." */
void af_format_audit(char *buf, size_t cap, const char *who, const af_decision_reply_t *d,
                     const char *inbox_item_id, const char *errno_name, int direct_bypass);

#endif /* AF_JSON_H */
