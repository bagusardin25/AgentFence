/* af_client.c — see af_client.h (QNX 8.0). */
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <devctl.h>
#include <sys/utsname.h>

#include "af_client.h"
#include "af_core.h"

int af_cl_open(const char *path)
{
    const int fd = open(path, O_RDWR);
    if (fd < 0) fprintf(stderr, "[client] open(%s): %s\n", path, strerror(errno));
    return fd;
}

int af_cl_devctl(int fd, int dcmd, void *data, size_t n)
{
    if (fd < 0) return AF_ERR_IO;
    const int rc = devctl(fd, dcmd, data, n, NULL);
    switch (rc) {
    case EOK:      return AF_OK;
    case EPERM:
    case EACCES:   return AF_ERR_PERM;
    case EINVAL:
    case EBADMSG:
    case EMSGSIZE:
    case ENOTTY:   return AF_ERR_INVAL;
    case EALREADY: return AF_ERR_STATE;
    case ENOENT:   return AF_ERR_NOENT; /* the fence's "no such pid" */
    case ENOSPC:   return AF_ERR_FULL;
    default:
        fprintf(stderr, "[client] devctl 0x%x: %s\n", (unsigned)dcmd, strerror(rc));
        return AF_ERR_IO;
    }
}

int af_cl_devctl_at(int *fd, const char *path, int dcmd, void *data, size_t n)
{
    if (*fd < 0) *fd = af_cl_open(path);
    if (*fd < 0) return AF_ERR_IO;
    int rc = devctl(*fd, dcmd, data, n, NULL);
    /* stale connection: the server was restarted (EBADF) or died (ESRCH). ENOENT is an
     * answer from the fence, not a stale connection, so it is never sent twice. */
    if (rc == EBADF || rc == ESRCH) {
        close(*fd);
        *fd = af_cl_open(path);
        if (*fd < 0) return AF_ERR_IO;
        rc = devctl(*fd, dcmd, data, n, NULL);
    }
    if (rc == EOK) return AF_OK;
    /* reuse the errno mapping of af_cl_devctl without a second call */
    switch (rc) {
    case EPERM:
    case EACCES:   return AF_ERR_PERM;
    case EINVAL:
    case EBADMSG:
    case EMSGSIZE:
    case ENOTTY:   return AF_ERR_INVAL;
    case EALREADY: return AF_ERR_STATE;
    case ENOENT:   return AF_ERR_NOENT; /* the fence's "no such pid" */
    case ENOSPC:   return AF_ERR_FULL;
    default:
        fprintf(stderr, "[client] devctl 0x%x on %s: %s\n", (unsigned)dcmd, path, strerror(rc));
        return AF_ERR_IO;
    }
}

const char *af_cl_errno_name(int err)
{
    switch (err) {
    case EACCES:       return "EACCES";
    case EPERM:        return "EPERM";
    case ENOENT:       return "ENOENT";
    case ECONNREFUSED: return "ECONNREFUSED";
    case EINVAL:       return "EINVAL";
    case EIO:          return "EIO";
    case ENOSYS:       return "ENOSYS";
    case EBUSY:        return "EBUSY";
    case ENODEV:       return "ENODEV";
    case ENXIO:        return "ENXIO";
    default: {
        static char buf[24];
        snprintf(buf, sizeof buf, "errno_%d", err);
        return buf;
    }
    }
}

uint64_t af_cl_now(void *user)
{
    (void)user;
    struct timespec ts;
    clock_gettime(CLOCK_REALTIME, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

void af_cl_sleep(void *user, unsigned ms)
{
    (void)user;
    struct timespec ts = { (time_t)(ms / 1000u), (long)(ms % 1000u) * 1000000L };
    nanosleep(&ts, NULL);
}

const char *af_cl_uname(void)
{
    static char buf[1400];
    struct utsname u;
    if (uname(&u) == 0) snprintf(buf, sizeof buf, "%s %s %s %s %s", u.sysname, u.nodename, u.release, u.version, u.machine);
    else snprintf(buf, sizeof buf, "QNX (uname failed)");
    return buf;
}
