/*
 * af_prio_probe.c — which priority may a process of a given secpol type take on the
 * QNX 8.0 secure image, and can an agent starve the 100 Hz control loop?
 * Run by qnx/scripts/attack_probes.sh (evidence/attack_probes.log).
 *
 *   af_prio_probe set <prio>         try SCHED_FIFO <prio> on itself, print the result
 *   af_prio_probe spin <prio> <ms>   one SCHED_FIFO <prio> busy thread per CPU for <ms>
 */
#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>

static uint64_t mono_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000u + (uint64_t)ts.tv_nsec / 1000000u;
}

static int set_fifo(int prio)
{
    struct sched_param sp;
    memset(&sp, 0, sizeof sp);
    sp.sched_priority = prio;
    return pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
}

static uint64_t g_until;
static int g_prio;

static void *spin(void *arg)
{
    (void)arg;
    const int rc = set_fifo(g_prio);
    volatile uint64_t n = 0;
    while (mono_ms() < g_until) n++;
    return (void *)(intptr_t)rc;
}

int main(int argc, char **argv)
{
    setvbuf(stdout, NULL, _IOLBF, 0);
    if (argc >= 3 && strcmp(argv[1], "set") == 0) {
        const int prio = atoi(argv[2]);
        const int rc = set_fifo(prio);
        struct sched_param sp;
        int pol = -1;
        pthread_getschedparam(pthread_self(), &pol, &sp);
        printf("uid %d: SCHED_FIFO %d -> rc %d (%s); now policy %d prio %d; sched_get_priority_max(FIFO) %d\n",
               (int)getuid(), prio, rc, strerror(rc), pol, sp.sched_priority, sched_get_priority_max(SCHED_FIFO));
        return rc == EOK ? 0 : 1;
    }
    if (argc >= 4 && strcmp(argv[1], "spin") == 0) {
        g_prio = atoi(argv[2]);
        const int ms = atoi(argv[3]);
        const int ncpu = _syspage_ptr->num_cpu;
        g_until = mono_ms() + (uint64_t)ms;
        pthread_t t[8];
        const int n = ncpu < 8 ? ncpu : 8;
        for (int i = 0; i < n; i++) pthread_create(&t[i], NULL, spin, NULL);
        int ok = 0;
        for (int i = 0; i < n; i++) {
            void *r = NULL;
            pthread_join(t[i], &r);
            ok += (intptr_t)r == EOK;
        }
        printf("uid %d: %d busy thread(s) at SCHED_FIFO %d for %d ms on %d CPU(s); %d got the priority\n",
               (int)getuid(), n, g_prio, ms, ncpu, ok);
        return 0;
    }
    fprintf(stderr, "usage: af_prio_probe set <prio> | spin <prio> <ms>\n");
    return 2;
}
