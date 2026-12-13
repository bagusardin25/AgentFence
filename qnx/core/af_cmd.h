/*
 * af_cmd.h — line protocol spoken by agent_shim / af_consoled (QNX) and af_hostsim
 * (host) to the bridge. One request line in, one JSON line out. Spec:
 * bridge/PROTOCOL.md. Portable C11; the backend vtable hides devctl vs. in-process.
 */
#ifndef AF_CMD_H
#define AF_CMD_H

#include <stdio.h>
#include "af_core.h"

#define AF_ROLE_BIT_AGENT   1  /* hello call bypass inbox suite */
#define AF_ROLE_BIT_CONSOLE 2  /* hello status taint ack clear search upsert reset policy */

#define AF_CMD_LINE_MAX 4096
#define AF_CMD_OUT_MAX  (128 * 1024)

typedef struct {
    void *user;
    const char *target;                 /* shown in hello, e.g. uname -a or "host simulator" */
    uint64_t (*now_ns)(void *user);
    void (*sleep_ms)(void *user, unsigned ms);
    int  (*whoami)(void *user, af_identity_t *out);
    int  (*tool_call)(void *user, const af_tool_req_t *req, af_decision_reply_t *out);
    /* Try to open /dev/hw_* directly. Return 1 and set *err when refused, 0 when the
     * open SUCCEEDED (a bypass), or a negative af_status_t. */
    int  (*direct_open)(void *user, af_device_t dev, int *err);
    const char *(*errno_name)(int err);
    int  (*inbox)(void *user, const af_inbox_req_t *req, af_inbox_reply_t *out);
    int  (*ack)(void *user, const char *event_id, af_decision_reply_t *out);
    int  (*clear_taint)(void *user, int32_t pid);
    int  (*status)(void *user, af_status_snapshot_t *out);
    int  (*taint_list)(void *user, af_taint_list_t *out);
    int  (*search)(void *user, const af_search_req_t *req, af_search_reply_t *out);
    int  (*upsert)(void *user, const af_upsert_req_t *req, af_upsert_reply_t *out);
    int  (*reset)(void *user);
    int  (*policy)(void *user, af_policy_t *out);
} af_backend_t;

/* Handle one request line (modified in place). Writes one JSON object without a
 * trailing newline into out. Returns 1 if the line was "quit", else 0. */
int af_cmd_handle(const af_backend_t *b, int roles, char *line, char *out, size_t cap);

/* Read lines from in until EOF or "quit"; write one JSON line per request. */
int af_cmd_serve(const af_backend_t *b, int roles, FILE *in, FILE *out);

/* Decimal string -> double, correctly rounded for plain decimals (BUGS #31). 1 if valid. */
int af_parse_decimal(const char *s, double *v);

#endif /* AF_CMD_H */
