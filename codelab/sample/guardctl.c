/*
 * guardctl.c - a client for /dev/guard (QNX 8.0).
 *
 *   guardctl get           read the setpoint
 *   guardctl set <rpm>     change it (the server allows this for operator_t only)
 *   guardctl probe         send four bad requests on purpose, then read the setpoint
 *
 * Start it with a security type, for example:  on -T viewer_t ./guardctl get
 */
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/iomsg.h>
#include <sys/neutrino.h>

#include "guard.h"

static const char *ename(int e)
{
    switch (e) {
    case EOK:      return "EOK";
    case EPERM:    return "EPERM";
    case ENOENT:   return "ENOENT";
    case EBADF:    return "EBADF";
    case EACCES:   return "EACCES";
    case EINVAL:   return "EINVAL";
    case EBADMSG:  return "EBADMSG";
    case EMSGSIZE: return "EMSGSIZE";
    default:       return "errno";
    }
}

static int open_guard(int mode)
{
    const int fd = open(GUARD_PATH, mode);
    if (fd == -1) printf("open(%s): %s (%s)\n", GUARD_PATH, ename(errno), strerror(errno));
    return fd;
}

static void show(const char *what, const guard_msg_t *m)
{
    printf("%s: setpoint=%d rpm  (server saw pid=%d type=%s id=%u)\n", what, (int)m->rpm,
           (int)m->caller_pid, m->caller_type, (unsigned)m->caller_type_id);
}

/* devctl() returns an errno value itself (EOK on success); it does not set errno. */
static int do_get(void)
{
    const int fd = open_guard(O_RDONLY);
    if (fd == -1) return 1;
    guard_msg_t m;
    memset(&m, 0, sizeof m);
    const int rc = devctl(fd, DCMD_GUARD_GET, &m, sizeof m, NULL);
    close(fd);
    if (rc != EOK) {
        printf("get: refused: %s (%s)\n", ename(rc), strerror(rc));
        return 1;
    }
    show("get", &m);
    return 0;
}

static int do_set(int rpm)
{
    const int fd = open_guard(O_RDWR);
    if (fd == -1) return 1;
    guard_msg_t m;
    memset(&m, 0, sizeof m);
    m.rpm = rpm;
    const int rc = devctl(fd, DCMD_GUARD_SET, &m, sizeof m, NULL);
    close(fd);
    if (rc != EOK) {
        printf("set: refused: %s (%s)\n", ename(rc), strerror(rc));
        return 1;
    }
    show("set", &m);
    return 0;
}

/* DCMD_GUARD_SET sent by hand, so that the message can be wrong on purpose.
 * On QNX a file descriptor is a connection id: MsgSendv() on it reaches the
 * resource manager, exactly as devctl() does. */
static int raw_set(int fd, int32_t rpm, size_t body_bytes, size_t reply_bytes)
{
    io_devctl_t msg;
    guard_msg_t body, back;
    memset(&msg, 0, sizeof msg);
    memset(&body, 0, sizeof body);
    body.rpm = rpm;
    msg.i.type = _IO_DEVCTL;
    msg.i.combine_len = sizeof msg.i;
    msg.i.dcmd = DCMD_GUARD_SET;
    msg.i.nbytes = sizeof body; /* the header always claims a whole body ... */
    iov_t siov[2], riov[2];
    SETIOV(&siov[0], &msg.i, sizeof msg.i);
    SETIOV(&siov[1], &body, body_bytes); /* ... but only body_bytes are sent */
    SETIOV(&riov[0], &msg.o, sizeof msg.o);
    SETIOV(&riov[1], &back, reply_bytes);
    return MsgSendv(fd, siov, 2, riov, 2) == -1 ? errno : EOK;
}

static void report(const char *what, int rc)
{
    printf("probe %-44s -> %s (%s)\n", what, ename(rc), strerror(rc));
}

static int do_probe(void)
{
    guard_msg_t m;
    memset(&m, 0, sizeof m);
    m.rpm = 2000;
    int fd = open_guard(O_RDONLY);
    if (fd == -1) return 1;
    report("1: SET 2000 through a read-only fd", devctl(fd, DCMD_GUARD_SET, &m, sizeof m, NULL));
    close(fd);

    fd = open_guard(O_RDWR);
    if (fd == -1) return 1;
    report("2: SET 2000, header only, no body", raw_set(fd, 2000, 0, sizeof(guard_msg_t)));
    report("3: SET 2000 with a 4-byte reply buffer", raw_set(fd, 2000, sizeof(guard_msg_t), 4));
    report("4: SET 9999 (above GUARD_MAX_RPM)", raw_set(fd, 9999, sizeof(guard_msg_t), sizeof(guard_msg_t)));
    close(fd);
    return do_get();
}

int main(int argc, char **argv)
{
    if (argc == 2 && strcmp(argv[1], "get") == 0) return do_get();
    if (argc == 3 && strcmp(argv[1], "set") == 0) return do_set(atoi(argv[2]));
    if (argc == 2 && strcmp(argv[1], "probe") == 0) return do_probe();
    fprintf(stderr, "usage: guardctl get | set <rpm> | probe\n");
    return 2;
}
