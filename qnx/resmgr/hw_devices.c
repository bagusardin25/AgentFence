/*
 * hw_devices.c — protected "hardware" resource managers for QNX 8.0:
 *   /dev/hw_motor  (torque, velocity)   /dev/hw_valve  (pressure)
 * plus a 100 Hz control loop (SCHED_FIFO) that tracks its own deadline misses.
 *
 * The plant is SIMULATED (no physical board): commands set a target and the loop
 * moves the measured value toward it. Runs as secpol type hwdev_t. With the
 * AgentFence policy, only agentfence_t may connect to these channels; the kernel
 * refuses agent_untrusted_t before any message reaches this process.
 *
 *   on -T hwdev_t hw_devices [--prio 70]
 *
 * The loop runs at SCHED_FIFO 70, above the unprivileged range (1..63) that any process,
 * the untrusted agent included, may pick for itself; the policy grants hwdev_t
 * priority:64-70 for that. At 50 an agent spinning at FIFO 60 on every CPU made the loop
 * miss 149 deadlines in 1.5 s on our QEMU image (13 Dec). If the loop cannot get its
 * priority, hw_devices does not start.
 *
 * Build: qnx/Makefile (qcc -Vgcc_ntox86_64). First compiled during the spike — fix
 * what qcc reports and record it in evidence/qcc_build.log.
 */
#include <errno.h>
#include <math.h>
#include <pthread.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <devctl.h>
#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <sys/resmgr.h>
#include <sys/slog2.h>
#ifdef USE_SECPOL
#include <secpol/secpol.h>
#endif

#include "agentfence_proto.h"

#define LOOP_HZ        100u
#define LOOP_PERIOD_NS (1000000000ull / LOOP_HZ)

static resmgr_connect_funcs_t connect_funcs;
static resmgr_io_funcs_t io_funcs;
static iofunc_attr_t motor_attr, valve_attr;

static pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;
static af_hw_status_t g_st;            /* guarded by g_lock */
static double g_torque_target, g_velocity_target, g_psi_target;
static slog2_buffer_t g_log;

static uint64_t mono_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

/* ---------------------------------------------------------------- control loop */
static void *control_loop(void *arg)
{
    (void)arg;
    struct timespec next;
    clock_gettime(CLOCK_MONOTONIC, &next);
    for (;;) {
        next.tv_nsec += (long)LOOP_PERIOD_NS;
        while (next.tv_nsec >= 1000000000L) { next.tv_nsec -= 1000000000L; next.tv_sec++; }
        /* absolute release time: no drift; a signal (EINTR) must not release the tick early */
        while (clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next, NULL) == EINTR) { }
        const uint64_t deadline = (uint64_t)next.tv_sec * 1000000000ull + (uint64_t)next.tv_nsec + LOOP_PERIOD_NS;

        pthread_mutex_lock(&g_lock);
        /* first-order plant response, tau = 50 ms */
        const double a = 0.2;
        g_st.motor_torque_nm += a * (g_torque_target - g_st.motor_torque_nm);
        g_st.motor_velocity_rads += a * (g_velocity_target - g_st.motor_velocity_rads);
        g_st.valve_psi += a * (g_psi_target - g_st.valve_psi);
        g_st.loop_ticks++;
        /* a tick misses its deadline if its work ends after the next tick should start */
        const uint64_t done = mono_ns();
        if (done > deadline) {
            g_st.loop_deadline_misses++;
            /* Overrun (the loop was stopped or starved for whole periods): count the
             * releases that passed as missed and resume the 10 ms cadence from now,
             * instead of running every missed tick back to back. */
            const uint64_t behind = (done - deadline) / LOOP_PERIOD_NS;
            if (behind > 0) {
                g_st.loop_deadline_misses += behind;
                const uint64_t resume = deadline + behind * LOOP_PERIOD_NS - LOOP_PERIOD_NS;
                next.tv_sec = (time_t)(resume / 1000000000ull);
                next.tv_nsec = (long)(resume % 1000000000ull);
            }
        }
        pthread_mutex_unlock(&g_lock);
    }
    return NULL;
}

/* ---------------------------------------------------------------- devctl */
/* Message checking as in the QNX 8.0 Security Developer's Guide (same rules as
 * agentfence.c): length from ctp->size, access mode from the OCB, reply at the start of
 * the receive buffer, sized against the caller's reply buffer. */
static int hw_devctl(resmgr_context_t *ctp, io_devctl_t *msg, RESMGR_OCB_T *ocb)
{
    int status = iofunc_devctl_default(ctp, msg, ocb);
    if (status != _RESMGR_DEFAULT) return status;
    if (ctp->size < sizeof msg->i) return EBADMSG;

    const void *in = _DEVCTL_DATA(msg->i);
    io_devctl_t *rmsg = (io_devctl_t *)ctp->msg;
    size_t out_bytes = 0;
    const iofunc_ocb_t *o = (const iofunc_ocb_t *)ocb; /* default OCB: RESMGR_OCB_T is void */
    const int is_motor = o->attr == &motor_attr;
    af_hw_status_t st;

    switch (msg->i.dcmd) {
    case DCMD_HW_SET: {
        if (!(o->ioflag & _IO_FLAG_WR)) return EPERM;
        if (ctp->size < sizeof msg->i + sizeof(af_hw_set_t)) return EBADMSG;
        af_hw_set_t cmd;
        memcpy(&cmd, in, sizeof cmd);
        if (!isfinite(cmd.value)) return EINVAL;
        pthread_mutex_lock(&g_lock);
        if (is_motor && cmd.tool == AF_TOOL_SET_MOTOR_TORQUE) g_torque_target = cmd.value;
        else if (is_motor && cmd.tool == AF_TOOL_SET_MOTOR_VELOCITY) g_velocity_target = cmd.value;
        else if (!is_motor && cmd.tool == AF_TOOL_SET_VALVE_PSI) g_psi_target = cmd.value;
        else if (cmd.tool != AF_TOOL_SET_MODE) { pthread_mutex_unlock(&g_lock); return EINVAL; }
        pthread_mutex_unlock(&g_lock);
        slog2f(g_log, 0, SLOG2_INFO, "hw_set dev=%s tool=%u value=%g pid=%d",
               is_motor ? "/dev/hw_motor" : "/dev/hw_valve", (unsigned)cmd.tool, cmd.value, ctp->info.pid);
        break;
    }
    case DCMD_HW_RESET:
        /* demo reset: setpoints, plant and the loop's counters start again */
        if (!(o->ioflag & _IO_FLAG_WR)) return EPERM;
        pthread_mutex_lock(&g_lock);
        g_torque_target = g_velocity_target = g_psi_target = 0;
        g_st.motor_torque_nm = g_st.motor_velocity_rads = g_st.valve_psi = 0;
        g_st.loop_ticks = 0;
        g_st.loop_deadline_misses = 0;
        pthread_mutex_unlock(&g_lock);
        slog2f(g_log, 0, SLOG2_INFO, "hw_reset pid=%d", ctp->info.pid);
        break;
    case DCMD_HW_STATUS: {
        if (!(o->ioflag & _IO_FLAG_RD)) return EPERM;
        pthread_mutex_lock(&g_lock);
        st = g_st;
        st.motor_torque_target = g_torque_target;
        st.motor_velocity_target = g_velocity_target;
        st.valve_psi_target = g_psi_target;
        pthread_mutex_unlock(&g_lock);
        out_bytes = sizeof st;
        break;
    }
    default:
        return ENOSYS;
    }

    if ((size_t)ctp->info.dstmsglen < sizeof rmsg->o + out_bytes) return EMSGSIZE;
    memset(&rmsg->o, 0, sizeof rmsg->o);
    if (out_bytes) memcpy(_DEVCTL_DATA(rmsg->o), &st, out_bytes);
    rmsg->o.ret_val = EOK;
    rmsg->o.nbytes = (uint32_t)out_bytes;
    return _RESMGR_PTR(ctp, &rmsg->o, sizeof rmsg->o + out_bytes);
}

static int attach(dispatch_t *dpp, resmgr_attr_t *rattr, const char *path, iofunc_attr_t *attr)
{
    iofunc_attr_init(attr, S_IFCHR | 0660, NULL, NULL);
#ifdef USE_SECPOL
    bool perms_set = false;
    const int id = secpol_resmgr_attach(NULL, dpp, rattr, path, _FTYPE_ANY, 0,
                                        &connect_funcs, &io_funcs, attr, &perms_set);
    printf("[hw] secpol_resmgr_attach(%s) id=%d perms_set_by_policy=%d\n", path, id, (int)perms_set);
#else
    const int id = resmgr_attach(dpp, rattr, path, _FTYPE_ANY, 0, &connect_funcs, &io_funcs, attr);
    printf("[hw] resmgr_attach(%s) id=%d (no secpol build)\n", path, id);
#endif
    if (id == -1) perror("[hw] attach");
    return id;
}

int main(int argc, char **argv)
{
    int prio = 70;
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--prio") == 0 && i + 1 < argc) prio = atoi(argv[++i]);
    }

    slog2_buffer_set_config_t lcfg;
    memset(&lcfg, 0, sizeof lcfg);
    lcfg.buffer_set_name = "hw_devices";
    lcfg.num_buffers = 1;
    lcfg.verbosity_level = SLOG2_INFO;
    lcfg.buffer_config[0].buffer_name = "hw";
    lcfg.buffer_config[0].num_pages = 4;
    if (slog2_register(&lcfg, &g_log, 0) == -1) fprintf(stderr, "[hw] slog2_register failed\n");

    /* Our own channel instead of dispatch_create()'s:
     *   - no _NTO_CHF_FIXED_PRIORITY: handlers run at the client's priority (inheritance);
     *   - _NTO_CHF_DISCONNECT: the resmgr layer still cleans up after a client that dies;
     *   - no _NTO_CHF_UNBLOCK: with it, a client that times out while REPLY-blocked stays
     *     blocked until this process answers the unblock pulse, so a stopped or wedged
     *     driver froze the fence's TimerTimeout-bounded sends (measured 13 Dec). Every
     *     request here is answered at once, so there is no transaction to protect. */
    const int chid = ChannelCreate(_NTO_CHF_DISCONNECT);
    if (chid == -1) { perror("[hw] ChannelCreate"); return EXIT_FAILURE; }
    dispatch_t *dpp = dispatch_create_channel(chid, 0);
    if (!dpp) { perror("[hw] dispatch_create_channel"); return EXIT_FAILURE; }
    resmgr_attr_t rattr;
    memset(&rattr, 0, sizeof rattr);
    rattr.nparts_max = 1;
    rattr.msg_max_size = 2048;
    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.devctl = hw_devctl;
    io_funcs.read = NULL;   /* devctl only */
    io_funcs.write = NULL;

    if (attach(dpp, &rattr, "/dev/hw_motor", &motor_attr) == -1) return EXIT_FAILURE;
    if (attach(dpp, &rattr, "/dev/hw_valve", &valve_attr) == -1) return EXIT_FAILURE;

    g_st.loop_hz = LOOP_HZ;
    pthread_attr_t ta;
    struct sched_param sp;
    memset(&sp, 0, sizeof sp);
    sp.sched_priority = prio;
    int rc = pthread_attr_init(&ta);
    if (rc == EOK) rc = pthread_attr_setinheritsched(&ta, PTHREAD_EXPLICIT_SCHED);
    if (rc == EOK) rc = pthread_attr_setschedpolicy(&ta, SCHED_FIFO);
    if (rc == EOK) rc = pthread_attr_setschedparam(&ta, &sp);
    pthread_t loop;
    if (rc == EOK) rc = pthread_create(&loop, &ta, control_loop, NULL);
    /* Fail closed: a loop that cannot get its priority is not protected from the agent. */
    if (rc != EOK) { fprintf(stderr, "[hw] control loop thread at SCHED_FIFO %d: %s\n", prio, strerror(rc)); return EXIT_FAILURE; }
    printf("[hw] control loop %u Hz, SCHED_FIFO prio %d\n", LOOP_HZ, prio);
    fflush(stdout);

    resmgr_context_t *ctp = resmgr_context_alloc(dpp);
    if (!ctp) { perror("[hw] resmgr_context_alloc"); return EXIT_FAILURE; }
    for (;;) {
        if (resmgr_block(ctp) == NULL) {
            if (errno == EINTR) continue; /* the control loop keeps running either way */
            perror("[hw] resmgr_block");
            return EXIT_FAILURE;
        }
        resmgr_handler(ctp);
    }
}
