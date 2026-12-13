/* af_client.h — small QNX helpers shared by agent_shim and af_consoled. */
#ifndef AF_CLIENT_H
#define AF_CLIENT_H

#include <stddef.h>
#include <stdint.h>

int         af_cl_open(const char *path);                                   /* fd or -1, logs */
int         af_cl_devctl(int fd, int dcmd, void *data, size_t n);           /* -> af_status_t */
/* Like af_cl_devctl, but opens `path` on first use and reopens it once when the fd is
 * stale (the resource manager was restarted, or was not up when we started). */
int         af_cl_devctl_at(int *fd, const char *path, int dcmd, void *data, size_t n);
const char *af_cl_errno_name(int err);
uint64_t    af_cl_now(void *user);
void        af_cl_sleep(void *user, unsigned ms);
const char *af_cl_uname(void);                                              /* "QNX <host> 8.0.0 … x86_64" */

#endif /* AF_CLIENT_H */
