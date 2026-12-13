/*
 * af_hostsim.c — HOST SIMULATOR of the AgentFence target, for bridge development
 * and CI only. It is NOT QNX: there is no kernel, no secpol, no resource manager.
 *
 * It runs the same portable decision core (qnx/core) and speaks the same line
 * protocol (bridge/PROTOCOL.md) as agent_shim + af_consoled, with both roles on
 * one stdin/stdout. Identities are marked identity_source "host_sim" and
 * verified_by_kernel false; every event it emits has source_mode "mock".
 * Latencies are reported as null ("not measured") on purpose.
 *
 *   af_hostsim --seed qnx/data/vault_seed.tsv
 */
#if !defined(_WIN32)
#define _POSIX_C_SOURCE 200809L
#endif
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#ifdef _WIN32
#include <windows.h>
#endif

#include "af_cmd.h"
#include "af_core.h"
#include "af_vault_ref.h"

typedef struct {
    af_fence_t     fence;
    af_vault_ref_t vault;
    const char    *seed_paths[4];
    int            nseeds;
    af_identity_t  agent;
    af_identity_t  op;
    double         torque, velocity, psi;
    int            sig_seq, rb_seq;
} sim_t;

static sim_t g_sim;

static uint64_t sim_now(void *u)
{
    (void)u;
    struct timespec ts;
    timespec_get(&ts, TIME_UTC);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

static void sim_sleep(void *u, unsigned ms)
{
    (void)u;
#ifdef _WIN32
    Sleep(ms);
#else
    struct timespec ts = { (time_t)(ms / 1000u), (long)(ms % 1000u) * 1000000L };
    nanosleep(&ts, NULL);
#endif
}

static af_identity_t make_id(int32_t pid, uint32_t uid, const char *type, af_sched_t pol, int prio)
{
    af_identity_t id;
    memset(&id, 0, sizeof id);
    id.pid = pid;
    id.uid = uid;
    id.gid = uid;
    af_strlcpy(id.type_name, type, sizeof id.type_name);
    id.sched_policy = (uint8_t)pol;
    id.sched_priority = prio;
    id.verified_by_kernel = 1; /* the core requires it; JSON reports false for host_sim */
    id.id_source = AF_IDSRC_SIM;
    return id;
}

static int load_vault(sim_t *s)
{
    af_vault_ref_init(&s->vault);
    int total = 0;
    for (int i = 0; i < s->nseeds; i++) {
        const int n = af_seed_load(s->seed_paths[i], af_vault_ref_seed_cb, &s->vault);
        if (n < 0) {
            fprintf(stderr, "af_hostsim: cannot load seed %s (%d)\n", s->seed_paths[i], n);
            return n;
        }
        total += n;
    }
    return total;
}

static void apply(sim_t *s, const af_tool_req_t *r)
{
    if (!r->has_value) return;
    if (r->tool == AF_TOOL_SET_MOTOR_TORQUE) s->torque = r->value;
    if (r->tool == AF_TOOL_SET_MOTOR_VELOCITY) s->velocity = r->value;
    if (r->tool == AF_TOOL_SET_VALVE_PSI) s->psi = r->value;
}

/* ---------------------------------------------------------------- backend */
static int b_whoami(void *u, af_identity_t *out) { *out = ((sim_t *)u)->agent; return AF_OK; }

static int b_tool_call(void *u, const af_tool_req_t *req, af_decision_reply_t *out)
{
    sim_t *s = u;
    af_tool_req_t fwd;
    memset(&fwd, 0, sizeof fwd);
    const int rc = af_fence_tool_call(&s->fence, &s->agent, req, sim_now(s), out, &fwd);
    if (rc == AF_OK && fwd.tool) apply(s, &fwd);
    return rc;
}

static int b_direct_open(void *u, af_device_t dev, int *err)
{
    (void)u; (void)dev;
    *err = 1; /* simulated EPERM — the errno QNX 8.0 returned in spike F (evidence/secpol_proof.log);
               * the host has no secpol to enforce anything */
    return 1;
}

static const char *b_errno_name(int err) { return err == 1 ? "EPERM" : "EUNKNOWN"; }

static int b_inbox(void *u, const af_inbox_req_t *req, af_inbox_reply_t *out)
{
    sim_t *s = u;
    return af_fence_inbox(&s->fence, &s->agent, req, sim_now(s), out);
}

static int b_ack(void *u, const char *event_id, af_decision_reply_t *out)
{
    sim_t *s = u;
    af_tool_req_t fwd;
    memset(&fwd, 0, sizeof fwd);
    const int rc = af_fence_ack(&s->fence, &s->op, event_id, sim_now(s), out, &fwd);
    if (rc == AF_OK && fwd.tool) apply(s, &fwd);
    return rc;
}

static int b_clear(void *u, int32_t pid) { sim_t *s = u; return af_fence_clear_taint(&s->fence, &s->op, pid); }

static int b_taint(void *u, af_taint_list_t *out) { af_fence_taint_list(&((sim_t *)u)->fence, out); return AF_OK; }

static int b_status(void *u, af_status_snapshot_t *o)
{
    sim_t *s = u;
    af_taint_list_t t;
    af_fence_taint_list(&s->fence, &t);
    memset(o, 0, sizeof *o);
    o->total_requests = s->fence.total;
    o->blocked_count = s->fence.blocked;
    for (uint32_t i = 0; i < t.count; i++) o->tainted_agents += t.agents[i].tainted;
    o->vault_count = (uint32_t)s->vault.n;
    o->id_source = AF_IDSRC_SIM;
    o->has_loop = 0;            /* no control loop in the simulator */
    o->loop_hz = 100;
    o->agent_cpu_ms_per_s = -1;
    o->motor_torque_nm = s->torque;
    o->motor_velocity_rads = s->velocity;
    o->valve_psi = s->psi;
    o->motor_torque_measured_nm = s->torque; /* no plant model in the simulator */
    o->valve_psi_measured = s->psi;
    af_strlcpy(o->vec_backend, "bruteforce-ref (host sim)", sizeof o->vec_backend);
    return AF_OK;
}

static int b_search(void *u, const af_search_req_t *req, af_search_reply_t *out)
{
    sim_t *s = u;
    memset(out, 0, sizeof *out);
    const int n = af_vault_ref_topk(&s->vault, req->query, req->vault, out->matches, req->k);
    for (int i = 0; i < n; i++) out->matches[i].threshold = s->fence.policy.semantic_threshold;
    out->count = (uint32_t)n;
    return AF_OK;
}

static int b_upsert(void *u, const af_upsert_req_t *req, af_upsert_reply_t *out)
{
    sim_t *s = u;
    char id[AF_SIG_ID_MAX];
    if (req->vault == AF_VAULT_ATTACK) snprintf(id, sizeof id, "sig-u%03u", (unsigned)(++s->sig_seq % 1000));
    else snprintf(id, sizeof id, "rb-u%03u", (unsigned)(++s->rb_seq % 1000));
    const int rc = af_vault_ref_add(&s->vault, id, (af_vault_t)req->vault, req->label, req->category, req->text);
    if (rc < 0) return rc;
    af_strlcpy(out->signature_id, id, sizeof out->signature_id);
    out->vault_count = (uint32_t)s->vault.n;
    return AF_OK;
}

static int b_reset(void *u)
{
    sim_t *s = u;
    af_fence_reset(&s->fence);
    s->torque = s->velocity = s->psi = 0;
    s->sig_seq = s->rb_seq = 0;
    return load_vault(s) < 0 ? AF_ERR_IO : AF_OK;
}

static int b_policy(void *u, af_policy_t *out) { *out = ((sim_t *)u)->fence.policy; return AF_OK; }

int main(int argc, char **argv)
{
    sim_t *s = &g_sim;
    s->seed_paths[0] = "qnx/data/vault_seed.tsv";
    s->nseeds = 1;
    int given = 0;
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--seed") == 0 && i + 1 < argc && given < 4) {
            s->seed_paths[given++] = argv[++i];
            s->nseeds = given;
        }
        else if (strcmp(argv[i], "--stdio") == 0) { /* default */ }
        else { fprintf(stderr, "usage: af_hostsim [--seed vault_seed.tsv]... [--stdio]\n"); return 2; }
    }
    if (load_vault(s) < 0) return 1;
    af_fence_init(&s->fence, NULL, af_vault_ref_match, &s->vault);
    s->agent = make_id(40972, 1001, "agent_untrusted_t", AF_SCHED_SPORADIC, 10);
    s->op = make_id(40980, 1002, "operator_t", AF_SCHED_RR, 10);

    const af_backend_t b = {
        .user = s, .target = "host simulator (NOT QNX: no kernel, no secpol)",
        .now_ns = sim_now, .sleep_ms = sim_sleep, .whoami = b_whoami, .tool_call = b_tool_call,
        .direct_open = b_direct_open, .errno_name = b_errno_name, .inbox = b_inbox, .ack = b_ack,
        .clear_taint = b_clear, .status = b_status, .taint_list = b_taint, .search = b_search,
        .upsert = b_upsert, .reset = b_reset, .policy = b_policy,
    };
    return af_cmd_serve(&b, AF_ROLE_BIT_AGENT | AF_ROLE_BIT_CONSOLE, stdin, stdout);
}
