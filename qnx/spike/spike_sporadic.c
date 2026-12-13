/*
 * AgentFence QNX - spike: SCHED_SPORADIC budget + per-thread CPU clock (QNX SDP 8.0)
 *
 * A busy "agent" thread runs under SCHED_SPORADIC (high prio with a small budget,
 * then low prio). A busy "competitor" thread runs at a middle priority on the same
 * CPU. We read the agent thread's CPU time with ClockId()/ClockTime() and print the
 * share it got. This is an internal functional check of OUR configuration only;
 * it is never published as a performance number (QNX Everywhere license 4.6(i)).
 *
 * Usage on target:  spike_sporadic [seconds]   (default 2)
 */
#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/neutrino.h>

static volatile int stop_flag = 0;

static void pin_to_cpu0(const char *who)
{
    /* Keep both threads on one CPU so the budget is visible. */
    if (ThreadCtl(_NTO_TCTL_RUNMASK, (void *)(uintptr_t)0x1) == -1) {
        fprintf(stderr, "[sporadic] %s: ThreadCtl(RUNMASK) failed: %s\n", who, strerror(errno));
    }
}

static void *busy(void *arg)
{
    pin_to_cpu0((const char *)arg);
    volatile uint64_t x = 0;
    while (!stop_flag) {
        x++;
    }
    return NULL;
}

int main(int argc, char **argv)
{
    int seconds = (argc > 1) ? atoi(argv[1]) : 2;

    pthread_attr_t a;
    pthread_attr_init(&a);
    pthread_attr_setinheritsched(&a, PTHREAD_EXPLICIT_SCHED);
    pthread_attr_setschedpolicy(&a, SCHED_SPORADIC);

    struct sched_param sp;
    memset(&sp, 0, sizeof sp);
    sp.sched_priority = 20;          /* while budget lasts */
    sp.sched_ss_low_priority = 5;    /* after budget is used */
    sp.sched_ss_max_repl = 5;
    sp.sched_ss_repl_period.tv_sec = 0;
    sp.sched_ss_repl_period.tv_nsec = 10L * 1000 * 1000; /* 10 ms */
    sp.sched_ss_init_budget.tv_sec = 0;
    sp.sched_ss_init_budget.tv_nsec = 2L * 1000 * 1000;  /* 2 ms  */
    int rc = pthread_attr_setschedparam(&a, &sp);
    if (rc != 0) {
        fprintf(stderr, "[sporadic] setschedparam failed: %s\n", strerror(rc));
        return EXIT_FAILURE;
    }

    pthread_t agent, competitor;
    rc = pthread_create(&agent, &a, busy, "agent");
    if (rc != 0) {
        fprintf(stderr, "[sporadic] create agent failed: %s\n", strerror(rc));
        return EXIT_FAILURE;
    }

    pthread_attr_t b;
    pthread_attr_init(&b);
    pthread_attr_setinheritsched(&b, PTHREAD_EXPLICIT_SCHED);
    pthread_attr_setschedpolicy(&b, SCHED_RR);
    struct sched_param bp;
    memset(&bp, 0, sizeof bp);
    bp.sched_priority = 10;
    pthread_attr_setschedparam(&b, &bp);
    rc = pthread_create(&competitor, &b, busy, "competitor");
    if (rc != 0) {
        fprintf(stderr, "[sporadic] create competitor failed: %s\n", strerror(rc));
        return EXIT_FAILURE;
    }

    /* main thread runs above both so it can measure and stop them */
    struct sched_param mp;
    memset(&mp, 0, sizeof mp);
    mp.sched_priority = 30;
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &mp);

    clockid_t agent_clock = ClockId(0, (int)agent);
    if (agent_clock == -1) {
        fprintf(stderr, "[sporadic] ClockId failed: %s\n", strerror(errno));
    }

    sleep((unsigned)seconds);

    uint64_t agent_ns = 0;
    if (agent_clock != -1 && ClockTime(agent_clock, NULL, &agent_ns) == -1) {
        fprintf(stderr, "[sporadic] ClockTime failed: %s\n", strerror(errno));
    }
    stop_flag = 1;
    pthread_join(agent, NULL);
    pthread_join(competitor, NULL);

    double share = (double)agent_ns / ((double)seconds * 1e9);
    printf("[sporadic] agent cpu=%.1f ms over %d s (share %.1f%%; budget 2 ms / 10 ms = 20%% at high prio)\n",
           (double)agent_ns / 1e6, seconds, share * 100.0);
    return 0;
}
