/*
 * af_consoled.c — the operator console process (secpol type operator_t).
 *
 * Speaks the line protocol (bridge/PROTOCOL.md) on stdin/stdout: telemetry, taint
 * list, operator ack / clear, vault search and upsert, demo reset. The fence checks
 * the operator_t type it reads from the kernel on every one of these devctls; this
 * process has no privileges of its own beyond its type.
 *
 *   on -T operator_t af_consoled --stdio
 */
#include <stdio.h>
#include <string.h>

#include "af_client.h"
#include "af_cmd.h"
#include "af_core.h"
#include "agentfence_proto.h"

static int g_ctl = -1, g_vecdb = -1;

static int b_whoami(void *u, af_identity_t *out)
{
    (void)u;
    memset(out, 0, sizeof *out);
    return af_cl_devctl_at(&g_ctl, "/dev/agentfence", DCMD_AF_WHOAMI, out, sizeof *out);
}

static int b_ack(void *u, const char *event_id, af_decision_reply_t *out)
{
    (void)u;
    static af_ack_msg_t m;
    memset(&m, 0, sizeof m);
    af_strlcpy(m.req.event_id, event_id, sizeof m.req.event_id);
    const int rc = af_cl_devctl_at(&g_ctl, "/dev/agentfence", DCMD_AF_ACK, &m, sizeof m);
    if (rc == AF_OK) *out = m.reply;
    return rc;
}

static int b_clear(void *u, int32_t pid)
{
    (void)u;
    af_clear_taint_req_t r = { .pid = pid };
    return af_cl_devctl_at(&g_ctl, "/dev/agentfence", DCMD_AF_CLEAR_TAINT, &r, sizeof r);
}

static int b_status(void *u, af_status_snapshot_t *out)
{
    (void)u;
    memset(out, 0, sizeof *out);
    return af_cl_devctl_at(&g_ctl, "/dev/agentfence", DCMD_AF_STATUS, out, sizeof *out);
}

static int b_taint(void *u, af_taint_list_t *out)
{
    (void)u;
    memset(out, 0, sizeof *out);
    return af_cl_devctl_at(&g_ctl, "/dev/agentfence", DCMD_AF_TAINT_LIST, out, sizeof *out);
}

static int b_search(void *u, const af_search_req_t *req, af_search_reply_t *out)
{
    (void)u;
    static af_search_msg_t m;
    memset(&m, 0, sizeof m);
    m.req = *req;
    const int rc = af_cl_devctl_at(&g_vecdb, "/dev/agentfence/vecdb", DCMD_AF_SEARCH, &m, sizeof m);
    if (rc == AF_OK) *out = m.reply;
    return rc;
}

static int b_upsert(void *u, const af_upsert_req_t *req, af_upsert_reply_t *out)
{
    (void)u;
    static af_upsert_msg_t m;
    memset(&m, 0, sizeof m);
    m.req = *req;
    const int rc = af_cl_devctl_at(&g_vecdb, "/dev/agentfence/vecdb", DCMD_AF_UPSERT, &m, sizeof m);
    if (rc == AF_OK) *out = m.reply;
    return rc;
}

static int b_reset(void *u)
{
    (void)u;
    return af_cl_devctl_at(&g_ctl, "/dev/agentfence", DCMD_AF_RESET, NULL, 0);
}

/* The fence runs with af_policy_default(); runtime editing is PRD §4 "Should". */
static int b_policy(void *u, af_policy_t *out)
{
    (void)u;
    af_policy_default(out);
    return AF_OK;
}

int main(int argc, char **argv)
{
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--stdio") != 0) { fprintf(stderr, "usage: af_consoled --stdio\n"); return 2; }
    }
    /* devices are opened on first use and reopened if the fence restarts */

    const af_backend_t b = {
        .user = NULL, .target = af_cl_uname(), .now_ns = af_cl_now, .sleep_ms = af_cl_sleep,
        .whoami = b_whoami, .errno_name = af_cl_errno_name, .ack = b_ack, .clear_taint = b_clear,
        .status = b_status, .taint_list = b_taint, .search = b_search, .upsert = b_upsert,
        .reset = b_reset, .policy = b_policy,
    };
    return af_cmd_serve(&b, AF_ROLE_BIT_CONSOLE, stdin, stdout);
}
