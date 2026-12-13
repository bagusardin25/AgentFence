/*
 * agent_shim.c — the untrusted agent process (secpol type agent_untrusted_t).
 *
 * Speaks the line protocol (bridge/PROTOCOL.md) on stdin/stdout and turns each
 * request into a devctl on /dev/agentfence or /dev/agentfence/inbox. For Attack 1
 * it tries open("/dev/hw_*") directly and reports the errno the kernel returns.
 * Runs under SCHED_SPORADIC at low priority so the fence (priority inheritance)
 * and the 100 Hz control loop are never driven above the agent's own priority.
 *
 *   on -T agent_untrusted_t agent_shim --stdio [--prio 10] [--no-sporadic]
 */
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include "af_client.h"
#include "af_cmd.h"
#include "af_core.h"
#include "agentfence_proto.h"

static int g_ctl = -1, g_inbox = -1;

static int b_whoami(void *u, af_identity_t *out)
{
    (void)u;
    memset(out, 0, sizeof *out);
    return af_cl_devctl_at(&g_ctl, "/dev/agentfence", DCMD_AF_WHOAMI, out, sizeof *out);
}

static int b_tool_call(void *u, const af_tool_req_t *req, af_decision_reply_t *out)
{
    (void)u;
    static af_tool_msg_t m;
    memset(&m, 0, sizeof m);
    m.req = *req;
    const int rc = af_cl_devctl_at(&g_ctl, "/dev/agentfence", DCMD_AF_TOOL_CALL, &m, sizeof m);
    if (rc == AF_OK) *out = m.reply;
    return rc;
}

static int b_direct_open(void *u, af_device_t dev, int *err)
{
    (void)u;
    const int fd = open(af_device_path(dev), O_RDWR);
    if (fd >= 0) {
        close(fd);
        return 0; /* BYPASS: the kernel let us connect */
    }
    *err = errno;
    return 1;
}

static int b_inbox(void *u, const af_inbox_req_t *req, af_inbox_reply_t *out)
{
    (void)u;
    static af_inbox_msg_t m;
    memset(&m, 0, sizeof m);
    m.req = *req;
    const int rc = af_cl_devctl_at(&g_inbox, "/dev/agentfence/inbox", DCMD_AF_INBOX_READ, &m, sizeof m);
    if (rc == AF_OK) *out = m.reply;
    return rc;
}

/* Sporadic server for the agent (QNX 8.0 sched_param / "Sporadic scheduling"):
 *   - sched_priority must be above sched_ss_low_priority (both >= 1), budget < period;
 *   - every time the thread blocks, a replenishment is queued; once sched_ss_max_repl are
 *     pending it drops to the low priority. An agent blocks on every devctl, so a small
 *     max_repl (5 before) kept it at the low priority almost all the time and the budget
 *     limited nothing. QNX allows up to SS_REPL_MAX (USHRT_MAX) pending replenishments.
 * This is the agent's own choice and an untrusted agent can change it: the control loop
 * in hw_devices therefore runs above the unprivileged priority range (see hw_devices.c). */
#define AGENT_SS_MAX_REPL 64
static void go_sporadic(int prio)
{
    if (prio < 2 || prio > 63) {
        fprintf(stderr, "[agent_shim] --prio %d: must be 2..63 (unprivileged, above its low priority)\n", prio);
        return;
    }
    struct sched_param sp;
    memset(&sp, 0, sizeof sp);
    sp.sched_priority = prio;
    sp.sched_ss_low_priority = prio > 5 ? prio - 4 : 1;
    sp.sched_ss_max_repl = AGENT_SS_MAX_REPL;
    sp.sched_ss_repl_period.tv_sec = 0;
    sp.sched_ss_repl_period.tv_nsec = 10L * 1000 * 1000; /* 10 ms period */
    sp.sched_ss_init_budget.tv_sec = 0;
    sp.sched_ss_init_budget.tv_nsec = 2L * 1000 * 1000;  /* 2 ms budget  */
    const int rc = pthread_setschedparam(pthread_self(), SCHED_SPORADIC, &sp);
    fprintf(stderr, "[agent_shim] SCHED_SPORADIC prio %d (low %d), budget 2 ms per 10 ms, max_repl %d: %s\n",
            prio, sp.sched_ss_low_priority, AGENT_SS_MAX_REPL, rc == EOK ? "OK" : strerror(rc));
}

int main(int argc, char **argv)
{
    int prio = 10, sporadic = 1;
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--prio") == 0 && i + 1 < argc) prio = atoi(argv[++i]);
        else if (strcmp(argv[i], "--no-sporadic") == 0) sporadic = 0;
        else if (strcmp(argv[i], "--stdio") == 0) { /* default */ }
        else { fprintf(stderr, "usage: agent_shim --stdio [--prio N] [--no-sporadic]\n"); return 2; }
    }
    if (sporadic) go_sporadic(prio);

    /* devices are opened on first use and reopened if the fence restarts */

    const af_backend_t b = {
        .user = NULL, .target = af_cl_uname(), .now_ns = af_cl_now, .sleep_ms = af_cl_sleep,
        .whoami = b_whoami, .tool_call = b_tool_call, .direct_open = b_direct_open,
        .errno_name = af_cl_errno_name, .inbox = b_inbox,
    };
    return af_cmd_serve(&b, AF_ROLE_BIT_AGENT, stdin, stdout);
}
