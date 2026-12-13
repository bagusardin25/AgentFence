/*
 * af_core.h — portable decision core of /dev/agentfence.
 *
 * Pure C11 + libm. No QNX headers: the resource manager (qnx/resmgr/agentfence.c)
 * supplies the kernel-verified caller identity, the clock and the vector search,
 * and this core decides. The same code is unit-tested on a host compiler
 * (make -C qnx/core test) and cross-compiled with qcc for QNX 8.0.
 *
 * Rules mirror the browser simulation in web/src/mocks/engine.ts so the Studio's
 * mock mode and the QNX target agree on decisions for the same input.
 */
#ifndef AF_CORE_H
#define AF_CORE_H

#include <stddef.h>
#include <stdint.h>
#include "agentfence_proto.h"

/* ---------------------------------------------------------------- results */
typedef enum {
    AF_OK         = 0,
    AF_ERR_PERM   = -1, /* caller's kernel type may not do this      (HTTP 403) */
    AF_ERR_INVAL  = -2, /* malformed request                        (HTTP 400) */
    AF_ERR_STATE  = -3, /* event is not waiting for an operator ack (HTTP 409) */
    AF_ERR_NOENT  = -4, /* unknown pid                               (HTTP 404) */
    AF_ERR_FULL   = -5, /* table full                                (HTTP 503) */
    AF_ERR_IO     = -6  /* transport / device error                  (HTTP 502) */
} af_status_t;

int         af_status_http(int status);  /* AF_* -> HTTP status code */
const char *af_status_text(int status);

/* ---------------------------------------------------------------- lexical_v1 */
/* Deterministic lexical fingerprint, NOT an ML model: whole tokens (weight 1.0)
 * + '#'-padded char trigrams (weight 0.5), signed FNV-1a feature hashing into
 * 256 dims, L2-normalised. Bit-identical to web/src/mocks/embed.ts. */
#define AF_EMBED_DIM 256

void   af_embed_lexical(const char *text, float out[AF_EMBED_DIM]);
/* Number of lexical_v1 tokens (lower-cased [a-z0-9] runs, stop words removed) —
 * the same count as tokenize(text).length in web/src/mocks/embed.ts. */
int    af_lexical_token_count(const char *text);
/* Sliding windows over the lexical_v1 token list (BUGS #29): when text has more than
 * `win` tokens, calls fn(window_text) for every window of `win` tokens at step `stride`,
 * the last one aligned to the end. window_text is the lower-cased tokens joined by one
 * space (same features as the original span). Returns the number of windows, or -1 if
 * fn returned non-zero. Same rule as lexicalWindows() in web/src/mocks/embed.ts. */
#define AF_LEXICAL_WINDOW 16
#define AF_LEXICAL_STRIDE 8
typedef int (*af_window_fn)(void *user, const char *window_text);
int    af_lexical_windows(const char *text, int win, int stride, af_window_fn fn, void *user);
double af_cosine(const float a[AF_EMBED_DIM], const float b[AF_EMBED_DIM]);

/* ---------------------------------------------------------------- policy */
typedef struct {
    double semantic_threshold;   /* top-1 attack cosine >= this -> quarantine/block */
    int    semantic_arg_min_tokens; /* free-text args shorter than this are not matched (BUGS #1) */
    double max_torque_nm;
    double max_velocity_rads;
    double max_valve_psi;
    double rate_limit_rps;       /* token refill per second, per principal (uid + type) */
    double rate_burst;           /* bucket size */
    int    require_ack_when_tainted;
    double agent_sporadic_budget_ms;
    double agent_sporadic_period_ms;
} af_policy_t;

void af_policy_default(af_policy_t *p);

/* ---------------------------------------------------------------- vector search hook */
/* Top-1 nearest neighbour of `text` in `vault`. Returns 1 and fills *out when the
 * vault is not empty, 0 otherwise. On QNX this is sqlite-vec; in host tests it is
 * the brute-force reference in af_vault_ref.c. */
typedef int (*af_match_fn)(void *user, const char *text, af_vault_t vault, af_match_t *out);

/* ---------------------------------------------------------------- fence state */
typedef struct {
    int32_t  pid;              /* 0 = free slot */
    af_identity_t identity;    /* as first seen from the kernel */
    /* taint */
    int      tainted;
    char     reason_label[AF_LABEL_MAX];
    uint64_t since_ns;
    char     cleared_by[AF_CLEARED_BY_MAX];
    int      has_pending;
    char     pending_event_id[AF_EVENT_ID_MAX];
    af_tool_req_t pending_req;
    /* slot management (BUGS #32) */
    uint64_t last_seen_ns;     /* for reusing the least recently seen slot */
    int32_t  taint_from_pid;   /* taint inherited from this pid of the same uid, 0 = own */
} af_client_t;

/* Token bucket of one principal (uid + type). It is kept apart from the client slots, so
 * reusing a slot for a new pid never hands out a new bucket (audit A-01). */
#define AF_MAX_BUCKETS AF_MAX_CLIENTS
typedef struct {
    int      used;
    uint32_t uid;
    char     type_name[AF_TYPE_NAME_MAX];
    double   tokens;
    uint64_t last_refill_ns;
} af_bucket_t;

typedef struct {
    af_policy_t policy;
    af_match_fn match;
    void       *match_user;
    af_client_t clients[AF_MAX_CLIENTS];
    af_bucket_t buckets[AF_MAX_BUCKETS];
    uint32_t    seq;
    uint64_t    total;
    uint64_t    blocked;
} af_fence_t;

void      af_fence_init(af_fence_t *f, const af_policy_t *p, af_match_fn match, void *match_user);
/* Demo reset: forget clients, taint, buckets and counters. Event ids keep counting. */
void      af_fence_reset(af_fence_t *f);
af_role_t af_role_from_type(const char *type_name);

/* Agent tool call (caller must be agent_untrusted_t). On ALLOW, *forward (if not
 * NULL) receives the request to send on to /dev/hw_*. */
int af_fence_tool_call(af_fence_t *f, const af_identity_t *caller, const af_tool_req_t *req,
                       uint64_t now_ns, af_decision_reply_t *out, af_tool_req_t *forward);

/* Untrusted content entering the agent through /dev/agentfence/inbox. A match
 * quarantines the content (redacted copy delivered) and taints the reader's pid. */
int af_fence_inbox(af_fence_t *f, const af_identity_t *reader, const af_inbox_req_t *req,
                   uint64_t now_ns, af_inbox_reply_t *out);

/* Operator ack of a BLOCK_TAINTED event (caller must be operator_t). The envelope
 * still applies; on ALLOW_AFTER_ACK the held request goes to *forward once. The
 * agent stays tainted. The reply's caller is the agent whose request was held. */
int af_fence_ack(af_fence_t *f, const af_identity_t *op, const char *event_id,
                 uint64_t now_ns, af_decision_reply_t *out, af_tool_req_t *forward);

int af_fence_clear_taint(af_fence_t *f, const af_identity_t *op, int32_t pid);

/* Taint state of every agent_untrusted_t pid seen so far. */
void af_fence_taint_list(const af_fence_t *f, af_taint_list_t *out);

const af_client_t *af_fence_client(const af_fence_t *f, int32_t pid);

/* ---------------------------------------------------------------- own-code latency */
#define AF_LAT_RING 1024
typedef struct {
    uint32_t ns[AF_LAT_RING];
    uint32_t n;       /* samples stored (<= AF_LAT_RING) */
    uint32_t next;
} af_lat_t;

void     af_lat_reset(af_lat_t *l);
void     af_lat_add(af_lat_t *l, uint32_t ns);
uint32_t af_lat_percentile(const af_lat_t *l, double p);  /* nearest-rank; 0 if empty */

/* ---------------------------------------------------------------- names */
const char *af_decision_name(af_decision_t d);
const char *af_tool_name(af_tool_t t);
const char *af_tool_unit(af_tool_t t);
const char *af_device_path(af_device_t d);
af_device_t af_tool_device(af_tool_t t);
const char *af_vault_name(af_vault_t v);
const char *af_inbox_source_name(af_inbox_source_t s);
const char *af_sched_name(af_sched_t s);
const char *af_idsrc_name(af_idsrc_t s);
int         af_tool_parse(const char *s);         /* -1 if unknown */
int         af_inbox_source_parse(const char *s); /* -1 if unknown */
int         af_device_parse(const char *s);       /* "/dev/hw_motor" -> AF_DEV_HW_MOTOR, -1 */
int         af_vault_parse(const char *s);        /* "all" -> 0, "attack", "runbook", -1 */
int         af_decision_is_block(af_decision_t d);

/* Bounded copy that always NUL-terminates. Returns 1 if truncated. */
int af_strlcpy(char *dst, const char *src, size_t cap);

/* ---------------------------------------------------------------- vault seed */
/* qnx/data/vault_seed.tsv, one entry per line:
 *   signature_id <TAB> attack|runbook <TAB> label <TAB> category <TAB> text
 * Lines starting with '#' are comments. Generated from web/src/mocks/fixtures.ts
 * by qnx/core/tests/gen_golden.mjs so the browser and the target share one vault. */
typedef int (*af_seed_fn)(void *user, const char *signature_id, af_vault_t vault,
                          const char *label, const char *category, const char *text);

/* Returns the number of entries loaded, or a negative af_status_t. */
int af_seed_load(const char *path, af_seed_fn fn, void *user);

#endif /* AF_CORE_H */
