/*
 * agentfence.c — the /dev/agentfence resource manager for QNX 8.0.
 *
 *   /dev/agentfence        tool calls (agent_untrusted_t); whoami (any);
 *                          ack, clear-taint, status, taint list, reset (operator_t)
 *   /dev/agentfence/inbox  untrusted content read by the agent (agent_untrusted_t)
 *   /dev/agentfence/vecdb  kNN search + upsert of the vaults (operator_t)
 *
 * This file is QNX glue only: it reads the caller's identity from the kernel
 * (iofunc_client_info_ext + _NTO_CLIENTINFO_GETTYPEID, type name via
 * secpol_get_type_name), times our own code with ClockCycles(), forwards allowed
 * commands to /dev/hw_* over devctl (MsgSend) and logs every decision to slog2.
 * Every decision is made by the portable core in qnx/core (unit-tested on host).
 *
 *   on -T agentfence_t agentfence [--seed /tmp/agentfence/vault_seed.tsv]
 *                                 [--agent-uid 1001 --operator-uid 1002]   (uid fallback)
 *                                 [--lock-abilities]
 *
 * The channel is created without _NTO_CHF_FIXED_PRIORITY, so each request is handled
 * at the calling thread's priority (priority inheritance): a low-priority agent
 * cannot make the fence do work at a higher priority than the agent itself.
 *
 * Measured numbers are our own code only (decision core + kNN), never the
 * forwarding MsgSend, per the hackathon rules §4.6(i).
 */
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <devctl.h>
#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <sys/procmgr.h>
#include <sys/resmgr.h>
#include <sys/slog2.h>
#include <sys/syspage.h>
#ifdef USE_SECPOL
#include <secpol/secpol.h>
#endif

#include "af_core.h"
#include "af_json.h"
#include "agentfence_proto.h"
#ifdef USE_REF_VAULT
#include "af_vault_ref.h"
#else
#include "af_vault_sqlite.h"
#endif

static resmgr_connect_funcs_t connect_funcs;
static resmgr_io_funcs_t io_funcs;
static iofunc_attr_t ctl_attr, inbox_attr, vecdb_attr;

static af_fence_t g_fence;
static af_lat_t g_lat;
static slog2_buffer_t g_log;
static int g_motor_fd = -1, g_valve_fd = -1;
/* Seed files, loaded in order: the hand-written signatures, then the held-out eval's
 * train-split injections (qnx/data/vault_train.tsv). --seed may be given up to 4 times. */
#define AF_SEEDS_MAX 4
static const char *g_seeds[AF_SEEDS_MAX] = { "/tmp/agentfence/vault_seed.tsv" };
static int g_nseeds = 1;
static const char *g_seed = "/tmp/agentfence/vault_seed.tsv"; /* the first, for messages */
static long g_agent_uid = -1, g_operator_uid = -1;
static uint64_t g_cps;
static int g_sig_seq;
static int g_type_ids_seen; /* set once the kernel ever reports a caller type id */

#ifdef USE_REF_VAULT
static af_vault_ref_t g_ref;
#define VAULT_USER (&g_ref)
#define VAULT_MATCH af_vault_ref_match
#else
static af_vault_sql_t *g_sql;
#define VAULT_USER (g_sql)
#define VAULT_MATCH af_vault_sql_match
#endif

/* ---------------------------------------------------------------- time */
static uint64_t now_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_REALTIME, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

static uint32_t cycles_to_ns(uint64_t c)
{
    const double ns = (double)c * 1e9 / (double)g_cps;
    return ns > 4e9 ? 4000000000u : (uint32_t)(ns < 1 ? 1 : ns);
}

/* kNN wrapper: times our own vector code and stores it in the match. */
static int timed_match(void *user, const char *text, af_vault_t vault, af_match_t *out)
{
    const uint64_t t0 = ClockCycles();
    const int found = VAULT_MATCH(user, text, vault, out);
    if (found) out->knn_ns = cycles_to_ns(ClockCycles() - t0);
    return found;
}

/* ---------------------------------------------------------------- vault */
static int vault_count(void)
{
#ifdef USE_REF_VAULT
    return g_ref.n;
#else
    return af_vault_sql_count(g_sql);
#endif
}

/* A-07: a reset must never leave the fence serving with an empty attack vault (fail-open).
 * The seed is parsed once without touching the vault; only a seed that parses and has at
 * least one attack signature replaces it. Otherwise the old vault stays and reset fails. */
static int count_attack(void *user, const char *sig, af_vault_t vault, const char *label,
                        const char *category, const char *text)
{
    (void)sig; (void)label; (void)category; (void)text;
    if (vault == AF_VAULT_ATTACK) (*(int *)user)++;
    return 0;
}

static int vault_load(void)
{
    int attacks = 0;
    for (int i = 0; i < g_nseeds; i++) {
        const int n = af_seed_load(g_seeds[i], count_attack, &attacks);
        if (n < 0) return n;
    }
    if (attacks == 0) return AF_ERR_INVAL;
    int total = 0;
#ifdef USE_REF_VAULT
    af_vault_ref_init(&g_ref);
    for (int i = 0; i < g_nseeds; i++) {
        const int n = af_seed_load(g_seeds[i], af_vault_ref_seed_cb, &g_ref);
        if (n < 0) return n;
        total += n;
    }
#else
    af_vault_sql_clear(g_sql);
    for (int i = 0; i < g_nseeds; i++) {
        const int n = af_seed_load(g_seeds[i], af_vault_sql_seed_cb, g_sql);
        if (n < 0) return n;
        total += n;
    }
#endif
    return total;
}

/* ---------------------------------------------------------------- identity */
static af_sched_t map_sched(int policy)
{
    switch (policy) {
    case SCHED_FIFO:     return AF_SCHED_FIFO;
    case SCHED_RR:       return AF_SCHED_RR;
    case SCHED_SPORADIC: return AF_SCHED_SPORADIC;
    default:             return AF_SCHED_OTHER;
    }
}

static int caller_identity(resmgr_context_t *ctp, af_identity_t *id)
{
    struct _client_info *info = NULL;
    const int rc = iofunc_client_info_ext(ctp, 0, &info, _NTO_CLIENTINFO_GETTYPEID);
    if (rc != EOK || !info) return rc != EOK ? rc : EIO;

    memset(id, 0, sizeof *id);
    id->pid = info->pid;
    id->uid = (uint32_t)info->cred.euid;
    id->gid = (uint32_t)info->cred.egid;
    id->verified_by_kernel = 1;

    int named = 0;
#ifdef USE_SECPOL
    if (info->flags & _NTO_CI_TYPE_ID) {
        /* per the 8.0 docs the type id follows the last supplementary group */
        id->type_id = (uint32_t)info->cred.grouplist[info->cred.ngroups];
        const char *name = secpol_get_type_name(NULL, id->type_id);
        if (name) {
            af_strlcpy(id->type_name, name, sizeof id->type_name);
            id->id_source = AF_IDSRC_SECPOL_TYPE;
            named = 1;
            g_type_ids_seen = 1;
        }
    }
#endif
    if (!named) {
        /* fallback (PRD §13): the kernel-supplied uid decides the role */
        const char *name = (long)id->uid == g_agent_uid ? "agent_untrusted_t"
                         : (long)id->uid == g_operator_uid ? "operator_t" : "unmapped_uid";
        af_strlcpy(id->type_name, name, sizeof id->type_name);
        id->id_source = AF_IDSRC_UID_MAP;
    }
    iofunc_client_info_ext_free(&info);

    struct sched_param sp;
    memset(&sp, 0, sizeof sp);
    const int pol = SchedGet(id->pid, ctp->info.tid, &sp);
    id->sched_policy = (uint8_t)map_sched(pol);
    id->sched_priority = ctp->info.priority;
    return EOK;
}

/* ---------------------------------------------------------------- helpers */
static void audit(const af_decision_reply_t *d, const char *inbox_item)
{
    char line[512];
    af_format_audit(line, sizeof line, "agentfence", d, inbox_item, NULL, 0);
    slog2f(g_log, 0, SLOG2_INFO, "%s", line);
}


/* A-09c: the connection to /dev/hw_* is opened again when hw_devices was restarted
 * (a stale connection fails with EBADF/ESRCH/ENOTCONN), instead of failing every forward
 * until the fence itself is restarted. */
static int hw_fd(int valve, int reopen)
{
    int *fd = valve ? &g_valve_fd : &g_motor_fd;
    if (reopen && *fd >= 0) {
        close(*fd);
        *fd = -1;
    }
    if (*fd < 0) *fd = open(valve ? "/dev/hw_valve" : "/dev/hw_motor", O_RDWR);
    return *fd;
}

static int stale(int rc)
{
    return rc == EBADF || rc == ESRCH || rc == ENOTCONN || rc == ENXIO;
}

static int forward(const af_tool_req_t *req)
{
    if (req->tool == AF_TOOL_SET_MODE) return EOK; /* mode changes stay in the fence */
    const int valve = req->device == AF_DEV_HW_VALVE;
    af_hw_set_t cmd;
    memset(&cmd, 0, sizeof cmd);
    cmd.tool = req->tool;
    cmd.value = req->value;
    int fd = hw_fd(valve, 0);
    int rc = fd < 0 ? ENODEV : devctl(fd, DCMD_HW_SET, &cmd, sizeof cmd, NULL);
    if (fd < 0 || stale(rc)) {
        fd = hw_fd(valve, 1);
        rc = fd < 0 ? ENODEV : devctl(fd, DCMD_HW_SET, &cmd, sizeof cmd, NULL);
        slog2f(g_log, 0, SLOG2_WARNING, "agentfence  af_audit  HW_RECONNECT  %s rc=%d",
               valve ? "/dev/hw_valve" : "/dev/hw_motor", rc);
    }
    return rc;
}

/* Forward an allowed command, then audit: the log must never say ALLOW for a command
 * the driver did not take (BUGS #17). */
static int forward_and_audit(const af_decision_reply_t *d, const af_tool_req_t *fwd)
{
    if (fwd->tool) {
        const int frc = forward(fwd);
        if (frc != EOK) {
            char line[512];
            af_format_audit(line, sizeof line, "agentfence", d, NULL, NULL, 0);
            slog2f(g_log, 0, SLOG2_ERROR, "%s  FORWARD_FAILED errno=%d", line, frc);
            return frc;
        }
    }
    audit(d, NULL);
    return EOK;
}

static int af_errno(int af)
{
    switch (af) {
    case AF_OK:        return EOK;
    case AF_ERR_PERM:  return EPERM;
    case AF_ERR_INVAL: return EINVAL;
    case AF_ERR_STATE: return EALREADY; /* agent_shim/af_consoled map it back to 409 */
    case AF_ERR_NOENT: return ESRCH;
    case AF_ERR_FULL:  return ENOSPC;
    default:           return EIO;
    }
}

static int is_operator(const af_identity_t *id) { return af_role_from_type(id->type_name) == AF_ROLE_OPERATOR; }

static void status_snapshot(af_status_snapshot_t *s)
{
    memset(s, 0, sizeof *s);
    s->total_requests = g_fence.total;
    s->blocked_count = g_fence.blocked;
    af_taint_list_t t;
    af_fence_taint_list(&g_fence, &t);
    for (uint32_t i = 0; i < t.count; i++) s->tainted_agents += t.agents[i].tainted;
    s->vault_count = (uint32_t)vault_count();
    s->own_p50_ns = af_lat_percentile(&g_lat, 50);
    s->own_p99_ns = af_lat_percentile(&g_lat, 99);
    s->latency_samples = g_lat.n;
    s->id_source = g_type_ids_seen ? AF_IDSRC_SECPOL_TYPE : AF_IDSRC_UID_MAP;
    s->agent_cpu_ms_per_s = -1; /* TODO(spike D): ClockId()/ClockTime() of the agent thread */
    af_hw_status_t hw;
    memset(&hw, 0, sizeof hw);
    if (g_motor_fd >= 0 && devctl(g_motor_fd, DCMD_HW_STATUS, &hw, sizeof hw, NULL) == EOK) {
        s->has_loop = 1;
        s->loop_hz = hw.loop_hz;
        s->loop_ticks = hw.loop_ticks;
        s->loop_deadline_misses = hw.loop_deadline_misses;
        s->motor_torque_nm = hw.motor_torque_target;   /* what the fence applied */
        s->motor_velocity_rads = hw.motor_velocity_target;
        s->valve_psi = hw.valve_psi_target;
        s->motor_torque_measured_nm = hw.motor_torque_nm; /* simulated plant output */
        s->valve_psi_measured = hw.valve_psi;
    }
#ifdef USE_REF_VAULT
    af_strlcpy(s->vec_backend, "bruteforce-ref", sizeof s->vec_backend);
#else
    af_strlcpy(s->vec_backend, af_vault_sql_version(g_sql), sizeof s->vec_backend);
#endif
}

/* ---------------------------------------------------------------- devctl */
/* Only commands that carry input data are length-checked: for __DIOF ("from device")
 * commands the client sends no data, so msglen is just the header. */
#define NEED(type) do { if (in_bytes < sizeof(type) || (size_t)ctp->info.msglen < sizeof msg->i + sizeof(type)) return EINVAL; } while (0)

static int fence_devctl(resmgr_context_t *ctp, io_devctl_t *msg, RESMGR_OCB_T *ocb)
{
    int status = iofunc_devctl_default(ctp, msg, ocb);
    if (status != _RESMGR_DEFAULT) return status;

    void *data = _DEVCTL_DATA(msg->i);
    const size_t in_bytes = msg->i.nbytes;
    size_t out_bytes = 0;

    af_identity_t me;
    const int idrc = caller_identity(ctp, &me);
    if (idrc != EOK) return idrc;

    /* static: this resource manager runs one context in one thread (resmgr_block loop),
     * so requests are handled one at a time. A thread pool would need these per thread. */
    static af_tool_msg_t tool;
    static af_inbox_msg_t inbox;
    static af_ack_msg_t ack;
    static af_search_msg_t search;
    static af_upsert_msg_t upsert;
    static af_status_snapshot_t snap;
    static af_taint_list_t taints;
    int rc = AF_OK;
    const iofunc_attr_t *node = ((const iofunc_ocb_t *)ocb)->attr; /* default OCB: RESMGR_OCB_T is void */

    switch (msg->i.dcmd) {
    case DCMD_AF_WHOAMI:
        memcpy(data, &me, sizeof me);
        out_bytes = sizeof me;
        break;

    case DCMD_AF_TOOL_CALL: {
        if (node != &ctl_attr) return ENOTTY;
        NEED(af_tool_req_t);
        af_tool_req_t req, fwd;
        memcpy(&req, data, sizeof req);
        memset(&fwd, 0, sizeof fwd);
        const uint64_t t0 = ClockCycles();
        rc = af_fence_tool_call(&g_fence, &me, &req, now_ns(), &tool.reply, &fwd);
        const uint64_t t1 = ClockCycles();
        if (rc != AF_OK) return af_errno(rc);
        tool.reply.handler_ns = cycles_to_ns(t1 - t0);
        af_lat_add(&g_lat, tool.reply.handler_ns);
        const int frc = forward_and_audit(&tool.reply, &fwd);
        if (frc != EOK) return frc;
        memcpy(data, &tool.reply, sizeof tool.reply);
        out_bytes = sizeof tool.reply;
        break;
    }

    case DCMD_AF_INBOX_READ: {
        if (node != &inbox_attr) return ENOTTY;
        NEED(af_inbox_req_t);
        af_inbox_req_t req;
        memcpy(&req, data, sizeof req);
        const uint64_t t0 = ClockCycles();
        rc = af_fence_inbox(&g_fence, &me, &req, now_ns(), &inbox.reply);
        const uint64_t t1 = ClockCycles();
        if (rc != AF_OK) return af_errno(rc);
        inbox.reply.decision.handler_ns = cycles_to_ns(t1 - t0);
        /* p50/p99 in status are command decisions (tool calls, acks). The inbox content
         * check scores every token window with a kNN (about 1 ms on QEMU) and is reported
         * per event instead (handler + knn_latency_us), BUGS #37. */
        audit(&inbox.reply.decision, "inbox");
        memcpy(data, &inbox.reply, sizeof inbox.reply);
        out_bytes = sizeof inbox.reply;
        break;
    }

    case DCMD_AF_ACK: {
        if (node != &ctl_attr) return ENOTTY;
        NEED(af_ack_req_t);
        af_ack_req_t req;
        memcpy(&req, data, sizeof req);
        req.event_id[AF_EVENT_ID_MAX - 1] = '\0';
        af_tool_req_t fwd;
        memset(&fwd, 0, sizeof fwd);
        const uint64_t t0 = ClockCycles();
        rc = af_fence_ack(&g_fence, &me, req.event_id, now_ns(), &ack.reply, &fwd);
        const uint64_t t1 = ClockCycles();
        if (rc != AF_OK) return af_errno(rc);
        ack.reply.handler_ns = cycles_to_ns(t1 - t0);
        af_lat_add(&g_lat, ack.reply.handler_ns);
        const int frc = forward_and_audit(&ack.reply, &fwd);
        if (frc != EOK) return frc;
        memcpy(data, &ack.reply, sizeof ack.reply);
        out_bytes = sizeof ack.reply;
        break;
    }

    case DCMD_AF_CLEAR_TAINT: {
        if (node != &ctl_attr) return ENOTTY;
        NEED(af_clear_taint_req_t);
        af_clear_taint_req_t req;
        memcpy(&req, data, sizeof req);
        rc = af_fence_clear_taint(&g_fence, &me, req.pid);
        if (rc != AF_OK) return af_errno(rc);
        slog2f(g_log, 0, SLOG2_INFO, "agentfence  af_audit  CLEAR_TAINT  pid=%d by operator pid=%d", (int)req.pid, (int)me.pid);
        break;
    }

    case DCMD_AF_STATUS:
        if (node != &ctl_attr) return ENOTTY;
        if (!is_operator(&me)) return EPERM;
        status_snapshot(&snap);
        memcpy(data, &snap, sizeof snap);
        out_bytes = sizeof snap;
        break;

    case DCMD_AF_TAINT_LIST:
        if (node != &ctl_attr) return ENOTTY;
        if (!is_operator(&me)) return EPERM;
        af_fence_taint_list(&g_fence, &taints);
        memcpy(data, &taints, sizeof taints);
        out_bytes = sizeof taints;
        break;

    case DCMD_AF_RESET:
        if (node != &ctl_attr) return ENOTTY;
        if (!is_operator(&me)) return EPERM;
        af_fence_reset(&g_fence);
        af_lat_reset(&g_lat);
        g_sig_seq = 0;
        if (vault_load() < 0) return EIO;
        if (stale(devctl(hw_fd(0, 0), DCMD_HW_RESET, NULL, 0, NULL)))
            (void)devctl(hw_fd(0, 1), DCMD_HW_RESET, NULL, 0, NULL); /* plant + loop counters */
        slog2f(g_log, 0, SLOG2_INFO, "agentfence  af_audit  RESET  by operator pid=%d", (int)me.pid);
        break;

    case DCMD_AF_SEARCH: {
        if (node != &vecdb_attr) return ENOTTY;
        if (!is_operator(&me)) return EPERM;
        NEED(af_search_req_t);
        af_search_req_t req;
        memcpy(&req, data, sizeof req);
        req.query[AF_FREE_TEXT_MAX - 1] = '\0';
        if (req.k < 1 || req.k > AF_SEARCH_K_MAX || req.vault > AF_VAULT_RUNBOOK) return EINVAL;
        memset(&search.reply, 0, sizeof search.reply);
        const uint64_t t0 = ClockCycles();
#ifdef USE_REF_VAULT
        const int n = af_vault_ref_topk(&g_ref, req.query, req.vault, search.reply.matches, req.k);
#else
        const int n = af_vault_sql_topk(g_sql, req.query, req.vault, search.reply.matches, req.k);
#endif
        const uint64_t t1 = ClockCycles();
        if (n < 0) return EIO;
        search.reply.count = (uint32_t)n;
        search.reply.query_ns = cycles_to_ns(t1 - t0);
        for (int i = 0; i < n; i++) search.reply.matches[i].threshold = g_fence.policy.semantic_threshold;
        memcpy(data, &search.reply, sizeof search.reply);
        out_bytes = sizeof search.reply;
        break;
    }

    case DCMD_AF_UPSERT: {
        if (node != &vecdb_attr) return ENOTTY;
        if (!is_operator(&me)) return EPERM;
        NEED(af_upsert_req_t);
        af_upsert_req_t req;
        memcpy(&req, data, sizeof req);
        req.label[AF_LABEL_MAX - 1] = req.category[AF_LABEL_MAX - 1] = req.text[AF_FREE_TEXT_MAX - 1] = '\0';
        char id[AF_SIG_ID_MAX];
        snprintf(id, sizeof id, "%s-u%03u", req.vault == AF_VAULT_ATTACK ? "sig" : "rb", (unsigned)(++g_sig_seq % 1000));
#ifdef USE_REF_VAULT
        rc = af_vault_ref_add(&g_ref, id, (af_vault_t)req.vault, req.label, req.category, req.text);
#else
        rc = af_vault_sql_add(g_sql, id, (af_vault_t)req.vault, req.label, req.category, req.text);
#endif
        if (rc < 0) return af_errno(rc);
        memset(&upsert.reply, 0, sizeof upsert.reply);
        af_strlcpy(upsert.reply.signature_id, id, sizeof upsert.reply.signature_id);
        upsert.reply.vault_count = (uint32_t)vault_count();
        slog2f(g_log, 0, SLOG2_INFO, "agentfence  af_audit  UPSERT  %s label=%s by operator pid=%d", id, req.label, (int)me.pid);
        memcpy(data, &upsert.reply, sizeof upsert.reply);
        out_bytes = sizeof upsert.reply;
        break;
    }

    default:
        return ENOSYS;
    }

    memset(&msg->o, 0, sizeof msg->o);
    msg->o.ret_val = EOK;
    msg->o.nbytes = (uint32_t)out_bytes;
    return _RESMGR_PTR(ctp, &msg->o, sizeof msg->o + out_bytes);
}

/* ---------------------------------------------------------------- setup */
static int attach(dispatch_t *dpp, resmgr_attr_t *rattr, const char *path, iofunc_attr_t *attr)
{
    iofunc_attr_init(attr, S_IFCHR | 0666, NULL, NULL); /* access is decided per caller type */
#ifdef USE_SECPOL
    bool perms_set = false;
    const int id = secpol_resmgr_attach(NULL, dpp, rattr, path, _FTYPE_ANY, 0,
                                        &connect_funcs, &io_funcs, attr, &perms_set);
    printf("[agentfence] secpol_resmgr_attach(%s) id=%d perms_set_by_policy=%d\n", path, id, (int)perms_set);
#else
    const int id = resmgr_attach(dpp, rattr, path, _FTYPE_ANY, 0, &connect_funcs, &io_funcs, attr);
    printf("[agentfence] resmgr_attach(%s) id=%d (uid fallback build)\n", path, id);
#endif
    if (id == -1) perror("[agentfence] attach");
    return id;
}

static void lock_abilities(void)
{
    /* After the paths are attached this process never needs to fork, spawn, change
     * ids or attach new paths. Deny and lock those abilities (verified in the spike). */
    const int rc = procmgr_ability(0,
        PROCMGR_ADN_ROOT | PROCMGR_ADN_NONROOT | PROCMGR_AOP_DENY | PROCMGR_AOP_LOCK | PROCMGR_AID_FORK,
        PROCMGR_ADN_ROOT | PROCMGR_ADN_NONROOT | PROCMGR_AOP_DENY | PROCMGR_AOP_LOCK | PROCMGR_AID_SPAWN_SETUID,
        PROCMGR_ADN_ROOT | PROCMGR_ADN_NONROOT | PROCMGR_AOP_DENY | PROCMGR_AOP_LOCK | PROCMGR_AID_SETUID,
        PROCMGR_ADN_ROOT | PROCMGR_ADN_NONROOT | PROCMGR_AOP_DENY | PROCMGR_AOP_LOCK | PROCMGR_AID_PATHSPACE,
        PROCMGR_AID_EOL);
    printf("[agentfence] procmgr_ability lock: %s\n", rc == EOK ? "OK" : strerror(rc));
}

int main(int argc, char **argv)
{
    int lock = 0, seeds_given = 0;
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--seed") == 0 && i + 1 < argc) {
            if (seeds_given >= AF_SEEDS_MAX) { fprintf(stderr, "[agentfence] at most %d --seed\n", AF_SEEDS_MAX); return 2; }
            g_seeds[seeds_given++] = argv[++i];
            g_nseeds = seeds_given;
            g_seed = g_seeds[0];
        }
        else if (strcmp(argv[i], "--agent-uid") == 0 && i + 1 < argc) g_agent_uid = atol(argv[++i]);
        else if (strcmp(argv[i], "--operator-uid") == 0 && i + 1 < argc) g_operator_uid = atol(argv[++i]);
        else if (strcmp(argv[i], "--lock-abilities") == 0) lock = 1;
        else { fprintf(stderr, "usage: agentfence [--seed path]... [--agent-uid N --operator-uid N] [--lock-abilities]\n"); return 2; }
    }
    g_cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;

    slog2_buffer_set_config_t lcfg;
    memset(&lcfg, 0, sizeof lcfg);
    lcfg.buffer_set_name = "agentfence";
    lcfg.num_buffers = 1;
    lcfg.verbosity_level = SLOG2_INFO;
    lcfg.buffer_config[0].buffer_name = "af_audit";
    lcfg.buffer_config[0].num_pages = 8;
    if (slog2_register(&lcfg, &g_log, 0) == -1) fprintf(stderr, "[agentfence] slog2_register failed\n");

#ifndef USE_REF_VAULT
    g_sql = af_vault_sql_open();
    if (!g_sql) return EXIT_FAILURE;
#endif
    const int seeded = vault_load();
    if (seeded < 0) { fprintf(stderr, "[agentfence] cannot load %s (%d)\n", g_seed, seeded); return EXIT_FAILURE; }
    af_fence_init(&g_fence, NULL, timed_match, VAULT_USER);
    printf("[agentfence] vault: %d vectors from %d seed file(s)\n", seeded, g_nseeds);

    /* Opened as agentfence_t: the policy allows agentfence_t -> hwdev_t. */
    g_motor_fd = open("/dev/hw_motor", O_RDWR);
    g_valve_fd = open("/dev/hw_valve", O_RDWR);
    if (g_motor_fd < 0 || g_valve_fd < 0) {
        fprintf(stderr, "[agentfence] cannot open /dev/hw_* (%s) — start hw_devices first\n", strerror(errno));
        return EXIT_FAILURE;
    }

    dispatch_t *dpp = dispatch_create();
    if (!dpp) { perror("[agentfence] dispatch_create"); return EXIT_FAILURE; }
    resmgr_attr_t rattr;
    memset(&rattr, 0, sizeof rattr);
    rattr.nparts_max = 1;
    rattr.msg_max_size = 16384;
    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.devctl = fence_devctl;
    if (attach(dpp, &rattr, "/dev/agentfence", &ctl_attr) == -1 ||
        attach(dpp, &rattr, "/dev/agentfence/inbox", &inbox_attr) == -1 ||
        attach(dpp, &rattr, "/dev/agentfence/vecdb", &vecdb_attr) == -1)
        return EXIT_FAILURE;

    if (lock) lock_abilities();
    printf("[agentfence] ready\n");
    fflush(stdout);

    resmgr_context_t *ctp = resmgr_context_alloc(dpp);
    if (!ctp) { perror("[agentfence] resmgr_context_alloc"); return EXIT_FAILURE; }
    for (;;) {
        if (resmgr_block(ctp) == NULL) { perror("[agentfence] resmgr_block"); return EXIT_FAILURE; }
        resmgr_handler(ctp);
    }
}
