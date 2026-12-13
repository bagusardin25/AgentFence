/*
 * AgentFence QNX - spike client (QNX SDP 8.0)
 *
 * Usage on target:  spike_client [path] [priority]
 *   path      device to open (default /dev/af_spike)
 *   priority  optional SCHED_RR priority for this thread; compare with the
 *             handler_prio printed by spike_resmgr to see priority inheritance.
 *
 * Run it under different security types with:  on -T <type> ./spike_client ...
 * Expected: the allowed type opens and writes; the denied type fails in open()
 * and the errno printed here is recorded verbatim in evidence/spike.log.
 */
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(int argc, char **argv)
{
    const char *path = (argc > 1) ? argv[1] : "/dev/af_spike";
    int prio = (argc > 2) ? atoi(argv[2]) : 0;

    if (prio > 0) {
        struct sched_param sp;
        memset(&sp, 0, sizeof sp);
        sp.sched_priority = prio;
        int rc = pthread_setschedparam(pthread_self(), SCHED_RR, &sp);
        if (rc != 0) {
            fprintf(stderr, "[client] pthread_setschedparam(%d) failed: %s\n", prio, strerror(rc));
        }
    }

    int policy = 0;
    struct sched_param cur;
    memset(&cur, 0, sizeof cur);
    pthread_getschedparam(pthread_self(), &policy, &cur);
    printf("[client] pid=%d uid=%d my_prio=%d my_policy=%d\n", (int)getpid(), (int)getuid(),
           cur.sched_priority, policy);

    int fd = open(path, O_WRONLY);
    if (fd < 0) {
        int e = errno;
        printf("[client] open(%s) DENIED errno=%d (%s)\n", path, e, strerror(e));
        return 2;
    }

    static const char msg[] = "hello from spike_client\n";
    ssize_t n = write(fd, msg, sizeof msg - 1);
    if (n < 0) {
        int e = errno;
        printf("[client] write FAILED errno=%d (%s)\n", e, strerror(e));
        close(fd);
        return 3;
    }
    printf("[client] open OK, wrote %zd bytes\n", n);
    close(fd);
    return 0;
}
