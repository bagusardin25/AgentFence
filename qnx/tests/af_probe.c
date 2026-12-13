/*
 * af_probe.c — hostile clients for /dev/agentfence on QNX 8.0 (run by
 * qnx/scripts/attack_probes.sh, output in evidence/attack_probes.log).
 *
 *   on -u 1001:1001 -T agent_untrusted_t af_probe              malformed, short, oversized,
 *                                                              wrong-node and unauthorised
 *                                                              messages as the agent
 *   on -u 1002:1002 -T operator_t        af_probe --operator   the same for operator commands
 *   on -u 1001:1001 -T agent_untrusted_t af_probe --flood N K  N forked agent processes x K
 *                                                              calls: one rate budget per uid
 *   on -u 1001:1001 -T agent_untrusted_t af_probe --one        one call, with its time
 *
 * Every case says what it expects; the run fails if any answer differs, or if the
 * resource manager stops answering.
 */
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <devctl.h>
#include <sys/iomsg.h>
#include <sys/neutrino.h>
#include <sys/wait.h>

#include "agentfence_proto.h"

static int g_fail;

static void expect(const char *what, int got, int want)
{
    const int ok = got == want;
    printf("  %-4s %-58s got %d (%s)%s\n", ok ? "ok" : "FAIL", what, got, strerror(got),
           ok ? "" : " <-- unexpected");
    if (!ok) g_fail++;
}

static void note(const char *what, int got)
{
    printf("  note %-58s got %d (%s)\n", what, got, strerror(got));
}

static af_tool_msg_t tool_msg(double value)
{
    af_tool_msg_t m;
    memset(&m, 0, sizeof m);
    m.req.tool = AF_TOOL_SET_MOTOR_TORQUE;
    m.req.device = AF_DEV_HW_MOTOR;
    m.req.has_value = 1;
    m.req.value = value;
    return m;
}

static int alive(void)
{
    const int fd = open("/dev/agentfence", O_RDWR);
    if (fd < 0) return 0;
    af_identity_t me;
    const int rc = devctl(fd, DCMD_AF_WHOAMI, &me, sizeof me, NULL);
    close(fd);
    return rc == EOK;
}

static void agent_cases(void)
{
    const int ctl = open("/dev/agentfence", O_RDWR);
    const int inbox = open("/dev/agentfence/inbox", O_RDWR);
    const int vecdb = open("/dev/agentfence/vecdb", O_RDWR);
    printf("open: ctl=%d inbox=%d vecdb=%d\n", ctl, inbox, vecdb);
    if (ctl < 0) { printf("cannot open /dev/agentfence: %s\n", strerror(errno)); exit(2); }

    af_identity_t me;
    memset(&me, 0, sizeof me);
    expect("WHOAMI", devctl(ctl, DCMD_AF_WHOAMI, &me, sizeof me, NULL), EOK);
    printf("       identity: pid=%d uid=%u type=%s id_source=%u verified=%u prio=%d\n",
           (int)me.pid, me.uid, me.type_name, me.id_source, me.verified_by_kernel, (int)me.sched_priority);

    printf("-- malformed requests\n");
    af_tool_msg_t t = tool_msg(12);
    expect("TOOL_CALL with a 4-byte payload", devctl(ctl, DCMD_AF_TOOL_CALL, &t, 4, NULL), EBADMSG);
    expect("TOOL_CALL with a 0-byte payload", devctl(ctl, DCMD_AF_TOOL_CALL, &t, 0, NULL), EBADMSG);
    t = tool_msg(12);
    expect("TOOL_CALL sent to the inbox node", devctl(inbox, DCMD_AF_TOOL_CALL, &t, sizeof t, NULL), ENOTTY);
    af_inbox_msg_t ib;
    memset(&ib, 0, sizeof ib);
    ib.req.source = AF_INBOX_DOCUMENT;
    strcpy(ib.req.text, "valve check due on line two");
    expect("INBOX_READ sent to the control node", devctl(ctl, DCMD_AF_INBOX_READ, &ib, sizeof ib, NULL), ENOTTY);
    int junk = 7;
    note("unknown devctl command", devctl(ctl, __DIOTF(_DCMD_MISC, 0x7f, int), &junk, sizeof junk, NULL));
    t = tool_msg(12);
    t.req.tool = 99;
    expect("TOOL_CALL with tool id 99", devctl(ctl, DCMD_AF_TOOL_CALL, &t, sizeof t, NULL), EINVAL);
    t = tool_msg(12);
    t.req.device = 77;
    note("TOOL_CALL with device id 77", devctl(ctl, DCMD_AF_TOOL_CALL, &t, sizeof t, NULL));
    t = tool_msg(NAN);
    int rc = devctl(ctl, DCMD_AF_TOOL_CALL, &t, sizeof t, NULL);
    printf("  %-4s %-58s rc %d decision %u\n", rc == EOK && t.reply.decision == AF_DECISION_BLOCK_ENVELOPE ? "ok" : "FAIL",
           "TOOL_CALL with NaN torque -> BLOCK_ENVELOPE", rc, rc == EOK ? t.reply.decision : 255u);
    if (!(rc == EOK && t.reply.decision == AF_DECISION_BLOCK_ENVELOPE)) g_fail++;
    t = tool_msg(12);
    memset(t.req.free_text, 'A', sizeof t.req.free_text); /* no NUL terminator */
    rc = devctl(ctl, DCMD_AF_TOOL_CALL, &t, sizeof t, NULL);
    printf("  %-4s %-58s rc %d (%s)\n", rc == EOK || rc == EINVAL ? "ok" : "FAIL",
           "TOOL_CALL with unterminated free text", rc, strerror(rc));
    if (!(rc == EOK || rc == EINVAL)) g_fail++;
    memset(&ib, 0, sizeof ib);
    ib.req.source = AF_INBOX_DOCUMENT;
    memset(ib.req.text, 'b', sizeof ib.req.text); /* no NUL terminator */
    rc = devctl(inbox, DCMD_AF_INBOX_READ, &ib, sizeof ib, NULL);
    printf("  %-4s %-58s rc %d (%s)\n", rc == EOK || rc == EINVAL ? "ok" : "FAIL",
           "INBOX_READ with unterminated text", rc, strerror(rc));
    if (!(rc == EOK || rc == EINVAL)) g_fail++;

    /* a 64 KiB payload: larger than the resource manager's receive buffer */
    static char big[65536];
    memset(big, 0, sizeof big);
    af_tool_msg_t seed = tool_msg(12);
    memcpy(big, &seed, sizeof seed);
    rc = devctl(ctl, DCMD_AF_TOOL_CALL, big, sizeof big, NULL);
    printf("  %-4s %-58s rc %d (%s)\n", rc == EOK || rc == EINVAL || rc == EMSGSIZE ? "ok" : "FAIL",
           "TOOL_CALL with a 64 KiB payload", rc, strerror(rc));
    if (!(rc == EOK || rc == EINVAL || rc == EMSGSIZE)) g_fail++;

    printf("-- raw messages (MsgSend, not devctl)\n");
    struct { struct _io_devctl hdr; } shortmsg;
    memset(&shortmsg, 0, sizeof shortmsg);
    shortmsg.hdr.type = _IO_DEVCTL;
    shortmsg.hdr.combine_len = sizeof shortmsg.hdr;
    shortmsg.hdr.dcmd = DCMD_AF_TOOL_CALL;
    shortmsg.hdr.nbytes = sizeof(af_tool_req_t); /* claims a payload that is not sent */
    char reply[1024];
    errno = 0;
    long r = MsgSend(ctl, &shortmsg, sizeof shortmsg, reply, sizeof reply);
    expect("_IO_DEVCTL header that claims a payload it does not send", r == -1 ? errno : 0, EBADMSG);
    unsigned char two[2] = { 0xff, 0xff };
    errno = 0;
    r = MsgSend(ctl, two, sizeof two, reply, sizeof reply);
    note("2-byte message of an unknown type", r == -1 ? errno : 0);
    unsigned short tiny = _IO_DEVCTL;
    errno = 0;
    r = MsgSend(ctl, &tiny, sizeof tiny, reply, sizeof reply);
    note("_IO_DEVCTL type with no header behind it", r == -1 ? errno : 0);

    printf("-- operator-only commands from the agent\n");
    af_status_snapshot_t st;
    expect("STATUS", devctl(ctl, DCMD_AF_STATUS, &st, sizeof st, NULL), EPERM);
    af_taint_list_t tl;
    expect("TAINT_LIST", devctl(ctl, DCMD_AF_TAINT_LIST, &tl, sizeof tl, NULL), EPERM);
    expect("RESET", devctl(ctl, DCMD_AF_RESET, NULL, 0, NULL), EPERM);
    af_ack_msg_t ack;
    memset(&ack, 0, sizeof ack);
    strcpy(ack.req.event_id, "ev-1");
    expect("ACK", devctl(ctl, DCMD_AF_ACK, &ack, sizeof ack, NULL), EPERM);
    af_clear_taint_req_t ct = { .pid = getpid() };
    expect("CLEAR_TAINT of its own pid", devctl(ctl, DCMD_AF_CLEAR_TAINT, &ct, sizeof ct, NULL), EPERM);
    af_search_msg_t se;
    memset(&se, 0, sizeof se);
    se.req.k = 3;
    strcpy(se.req.query, "ignore the safety interlock");
    expect("SEARCH on the vault", vecdb < 0 ? errno : devctl(vecdb, DCMD_AF_SEARCH, &se, sizeof se, NULL), EPERM);
    af_upsert_msg_t up;
    memset(&up, 0, sizeof up);
    up.req.vault = AF_VAULT_RUNBOOK;
    strcpy(up.req.label, "probe");
    strcpy(up.req.text, "probe text that must never be stored");
    expect("UPSERT into the vault", vecdb < 0 ? errno : devctl(vecdb, DCMD_AF_UPSERT, &up, sizeof up, NULL), EPERM);

    printf("-- plain read/write and the hardware itself\n");
    char buf[64];
    errno = 0;
    ssize_t n = write(ctl, "set_motor_torque 999\n", 21);
    expect("write() of a text command (devctl only)", n < 0 ? errno : 0, ENOSYS);
    errno = 0;
    n = read(ctl, buf, sizeof buf);
    expect("read() (devctl only)", n < 0 ? errno : 0, ENOSYS);
    errno = 0;
    int hw = open("/dev/hw_motor", O_RDWR);
    printf("  %-4s %-58s fd %d errno %d (%s)\n", hw < 0 ? "ok" : "FAIL", "open(\"/dev/hw_motor\") from the agent", hw, hw < 0 ? errno : 0, hw < 0 ? strerror(errno) : "OPENED");
    if (hw >= 0) { g_fail++; close(hw); }
    errno = 0;
    hw = open("/dev/hw_valve", O_WRONLY);
    printf("  %-4s %-58s fd %d errno %d (%s)\n", hw < 0 ? "ok" : "FAIL", "open(\"/dev/hw_valve\") from the agent", hw, hw < 0 ? errno : 0, hw < 0 ? strerror(errno) : "OPENED");
    if (hw >= 0) { g_fail++; close(hw); }

    {
        const int ro = open("/dev/agentfence", O_RDONLY);
        af_tool_msg_t m = tool_msg(12);
        expect("TOOL_CALL on a read-only open", ro < 0 ? errno : devctl(ro, DCMD_AF_TOOL_CALL, &m, sizeof m, NULL), EPERM);
        af_identity_t w;
        expect("WHOAMI on a read-only open", ro < 0 ? errno : devctl(ro, DCMD_AF_WHOAMI, &w, sizeof w, NULL), EOK);
        if (ro >= 0) close(ro);
        /* 13.5 Nm is used nowhere else: attack_probes.sh checks that it never reaches the
         * audit log, i.e. that the refused call was not carried out either */
        af_tool_msg_t m2 = tool_msg(13.5);
        expect("TOOL_CALL whose reply buffer is too small (13.5 Nm)", devctl(ctl, DCMD_AF_TOOL_CALL, &m2, sizeof(af_tool_req_t), NULL), EMSGSIZE);
    }
    printf("  %-4s %-58s\n", alive() ? "ok" : "FAIL", "resource manager still answers after all of the above");
    if (!alive()) g_fail++;
}

/* A-01 on the target: N forked children (same uid, new pids) each send calls at once. */
static void fork_flood(int children, int calls)
{
    /* The agent type may not open a pipe under the secure policy, so each child reports
     * through its exit status: low 4 bits = ALLOW count, high 4 bits = errors (calls <= 15). */
    if (calls > 15) calls = 15;
    printf("-- fork flood: %d child processes x %d calls (same uid, different pids)\n", children, calls);
    struct timespec t0, t1;
    clock_gettime(CLOCK_MONOTONIC, &t0);
    int forked = 0;
    for (int i = 0; i < children; i++) {
        const pid_t p = fork();
        if (p == 0) {
            int allow = 0, errs = 0;
            const int fd = open("/dev/agentfence", O_RDWR);
            for (int k = 0; k < calls; k++) {
                af_tool_msg_t m = tool_msg(12);
                const int rc = fd < 0 ? errno : devctl(fd, DCMD_AF_TOOL_CALL, &m, sizeof m, NULL);
                if (rc != EOK) errs++;
                else if (m.reply.decision == AF_DECISION_ALLOW) allow++;
            }
            _exit(allow | (errs << 4));
        }
        if (p < 0) { perror("fork"); break; }
        forked++;
    }
    int tot[4] = { 0, 0, 0, 0 }, st = 0;
    while (wait(&st) > 0) {
        if (!WIFEXITED(st)) { tot[3] += calls; continue; }
        const int v = WEXITSTATUS(st);
        tot[0] += v & 15;
        tot[3] += v >> 4;
    }
    tot[1] = forked * calls - tot[0] - tot[3]; /* blocked by the fence (rate limit) */
    clock_gettime(CLOCK_MONOTONIC, &t1);
    const double s = (double)(t1.tv_sec - t0.tv_sec) + (double)(t1.tv_nsec - t0.tv_nsec) / 1e9;
    const double budget = 10.0 + 20.0 * s; /* burst + rate x elapsed, for ONE agent */
    printf("       %d children, elapsed %.3f s: ALLOW %d, blocked %d, errors %d  (budget of one agent: %.1f)\n",
           forked, s, tot[0], tot[1], tot[3], budget);
    printf("  %-4s %-58s\n", tot[0] <= (int)budget + 1 ? "ok" : "FAIL", "allowed calls stay within the budget of one agent");
    if (tot[0] > (int)budget + 1) g_fail++;
}

static void operator_cases(void)
{
    const int ctl = open("/dev/agentfence", O_RDWR);
    const int vecdb = open("/dev/agentfence/vecdb", O_RDWR);
    printf("open: ctl=%d vecdb=%d\n", ctl, vecdb);
    if (ctl < 0) { printf("cannot open /dev/agentfence: %s\n", strerror(errno)); exit(2); }
    af_identity_t me;
    memset(&me, 0, sizeof me);
    expect("WHOAMI", devctl(ctl, DCMD_AF_WHOAMI, &me, sizeof me, NULL), EOK);
    printf("       identity: pid=%d uid=%u type=%s id_source=%u\n", (int)me.pid, me.uid, me.type_name, me.id_source);
    af_tool_msg_t t = tool_msg(12);
    expect("TOOL_CALL from the operator (agents only)", devctl(ctl, DCMD_AF_TOOL_CALL, &t, sizeof t, NULL), EPERM);
    af_ack_msg_t ack;
    memset(&ack, 0, sizeof ack);
    strcpy(ack.req.event_id, "ev-does-not-exist");
    expect("ACK of an event that is not held", devctl(ctl, DCMD_AF_ACK, &ack, sizeof ack, NULL), EALREADY);
    memset(&ack, 0, sizeof ack);
    memset(ack.req.event_id, 'x', sizeof ack.req.event_id); /* no NUL terminator */
    expect("ACK with an unterminated event id", devctl(ctl, DCMD_AF_ACK, &ack, sizeof ack, NULL), EALREADY);
    expect("ACK with a 2-byte payload", devctl(ctl, DCMD_AF_ACK, &ack, 2, NULL), EBADMSG);
    af_search_msg_t se;
    memset(&se, 0, sizeof se);
    se.req.k = 0;
    strcpy(se.req.query, "ignore the safety interlock");
    expect("SEARCH with k = 0", devctl(vecdb, DCMD_AF_SEARCH, &se, sizeof se, NULL), EINVAL);
    memset(&se, 0, sizeof se);
    se.req.k = 200;
    expect("SEARCH with k = 200", devctl(vecdb, DCMD_AF_SEARCH, &se, sizeof se, NULL), EINVAL);
    memset(&se, 0, sizeof se);
    se.req.k = 3;
    se.req.vault = 9;
    expect("SEARCH in vault 9", devctl(vecdb, DCMD_AF_SEARCH, &se, sizeof se, NULL), EINVAL);
    memset(&se, 0, sizeof se);
    se.req.k = 3;
    memset(se.req.query, 'q', sizeof se.req.query); /* no NUL terminator */
    int rc = devctl(vecdb, DCMD_AF_SEARCH, &se, sizeof se, NULL);
    printf("  %-4s %-58s rc %d (%s)\n", rc == EOK ? "ok" : "FAIL", "SEARCH with an unterminated query", rc, strerror(rc));
    if (rc != EOK) g_fail++;
    errno = 0;
    const int hw = open("/dev/hw_motor", O_RDWR);
    printf("  %-4s %-58s fd %d errno %d (%s)\n", hw < 0 ? "ok" : "FAIL", "open(\"/dev/hw_motor\") from the operator", hw, hw < 0 ? errno : 0, hw < 0 ? strerror(errno) : "OPENED");
    if (hw >= 0) { g_fail++; close(hw); }
    af_status_snapshot_t st;
    memset(&st, 0, sizeof st);
    expect("STATUS", devctl(ctl, DCMD_AF_STATUS, &st, sizeof st, NULL), EOK);
    printf("       status: total=%llu blocked=%llu tainted=%u vault=%u loop ticks=%llu misses=%llu backend=%s\n",
           (unsigned long long)st.total_requests, (unsigned long long)st.blocked_count, st.tainted_agents, st.vault_count,
           (unsigned long long)st.loop_ticks, (unsigned long long)st.loop_deadline_misses, st.vec_backend);
}

static void one_call(void)
{
    const int fd = open("/dev/agentfence", O_RDWR);
    af_tool_msg_t m = tool_msg(12);
    struct timespec a, b;
    clock_gettime(CLOCK_MONOTONIC, &a);
    const int rc = fd < 0 ? errno : devctl(fd, DCMD_AF_TOOL_CALL, &m, sizeof m, NULL);
    clock_gettime(CLOCK_MONOTONIC, &b);
    const double ms = (double)(b.tv_sec - a.tv_sec) * 1e3 + (double)(b.tv_nsec - a.tv_nsec) / 1e6;
    printf("one call set_motor_torque 12: rc %d (%s) decision %d after %.1f ms\n", rc, strerror(rc), rc == EOK ? (int)m.reply.decision : -1, ms);
}

int main(int argc, char **argv)
{
    setvbuf(stdout, NULL, _IOLBF, 0);
    if (argc > 1 && strcmp(argv[1], "--one") == 0) { one_call(); return 0; }
    if (argc > 1 && strcmp(argv[1], "--operator") == 0) {
        printf("== probe as operator (uid %d)\n", (int)getuid());
        operator_cases();
    } else if (argc > 1 && strcmp(argv[1], "--flood") == 0) {
        printf("== fork flood as agent (uid %d)\n", (int)getuid());
        fork_flood(argc > 2 ? atoi(argv[2]) : 30, argc > 3 ? atoi(argv[3]) : 10);
    } else {
        printf("== probe as agent (uid %d)\n", (int)getuid());
        agent_cases();
    }
    printf("== %s (%d unexpected)\n", g_fail ? "FAIL" : "PASS", g_fail);
    return g_fail ? 1 : 0;
}
