/*
 * AgentFence QNX - spike resource manager (QNX SDP 8.0)
 *
 * Proves, before the real /dev/agentfence is written:
 *   1. a path can be attached with secpol_resmgr_attach() (build with -DUSE_SECPOL),
 *   2. the kernel gives us the caller's PID, UIDs and security type ID
 *      (iofunc_client_info_ext() + _NTO_CLIENTINFO_GETTYPEID),
 *   3. the handler runs at the client's priority (message-passing priority inheritance).
 *
 * Usage on target:  spike_resmgr [path]        (default /dev/af_spike)
 * Not yet compiled: fix whatever qcc reports in the first spike run and note it in evidence/spike.log.
 */
#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <sys/resmgr.h>
#ifdef USE_SECPOL
#include <secpol/secpol.h>
#endif

static resmgr_connect_funcs_t connect_funcs;
static resmgr_io_funcs_t io_funcs;
static iofunc_attr_t dev_attr;

static void log_caller(resmgr_context_t *ctp, const char *op)
{
    /* Method 1: iofunc_client_info_ext with groups + type id requested. */
    struct _client_info *info = NULL;
    int rc = iofunc_client_info_ext(ctp, 0, &info, _NTO_CLIENTINFO_GETGROUPS | _NTO_CLIENTINFO_GETTYPEID);
    if (rc != EOK || info == NULL) {
        fprintf(stderr, "[spike] %s: iofunc_client_info_ext failed: %s\n", op, strerror(rc));
        return;
    }
    long type_id = -1;
    if (info->flags & _NTO_CI_TYPE_ID) {
        /* Per the 8.0 docs the type ID follows the last supplementary group. */
        type_id = (long)info->cred.grouplist[info->cred.ngroups];
    }

    /* Method 2: ConnectClientInfoExtraArgs returns the type id in its own out-parameter. */
    struct _client_info ci;
    memset(&ci, 0, sizeof ci);
    unsigned tid2 = 0;
    int rc2 = ConnectClientInfoExtraArgs(ctp->info.scoid, &ci, 0, NULL, 0, &tid2);
    long type_id2 = rc2 == -1 ? -1 : (long)tid2;

    const char *type_name = "(no policy)";
#ifdef USE_SECPOL
    long best = type_id >= 0 ? type_id : type_id2;
    if (best >= 0) {
        const char *n = secpol_get_type_name(NULL, (uint32_t)best);
        type_name = n ? n : "(unknown type id)";
    }
#endif

    int policy = 0;
    struct sched_param sp;
    memset(&sp, 0, sizeof sp);
    pthread_getschedparam(pthread_self(), &policy, &sp);

    printf("[spike] %s pid=%d ruid=%d euid=%d rgid=%d ci_flags=0x%x type_id=%ld type_id(extra_args)=%ld%s type=%s handler_prio=%d handler_policy=%d\n",
           op, (int)info->pid, (int)info->cred.ruid, (int)info->cred.euid, (int)info->cred.rgid,
           (unsigned)info->flags, type_id, type_id2, rc2 == -1 ? "(err)" : "", type_name, sp.sched_priority, policy);
    fflush(stdout);

    iofunc_client_info_ext_free(&info);
}

static int spike_open(resmgr_context_t *ctp, io_open_t *msg, RESMGR_HANDLE_T *handle, void *extra)
{
    log_caller(ctp, "open");
    return iofunc_open_default(ctp, msg, handle, extra);
}

static int spike_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb)
{
    int status = iofunc_write_verify(ctp, msg, ocb, NULL);
    if (status != EOK) {
        return status;
    }
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }
    log_caller(ctp, "write");
    _IO_SET_WRITE_NBYTES(ctp, _IO_WRITE_GET_NBYTES(msg));
    return EOK;
}

int main(int argc, char **argv)
{
    const char *path = (argc > 1) ? argv[1] : "/dev/af_spike";

    dispatch_t *dpp = dispatch_create();
    if (dpp == NULL) {
        perror("dispatch_create");
        return EXIT_FAILURE;
    }

    resmgr_attr_t rattr;
    memset(&rattr, 0, sizeof rattr);
    rattr.nparts_max = 1;
    rattr.msg_max_size = 2048;

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    connect_funcs.open = spike_open;
    io_funcs.write = spike_write;

    /* With a policy loaded, secpol_resmgr_attach() may replace these permissions. */
    iofunc_attr_init(&dev_attr, S_IFCHR | 0666, NULL, NULL);

#ifdef USE_SECPOL
    bool perms_set = false;
    int id = secpol_resmgr_attach(NULL, dpp, &rattr, path, _FTYPE_ANY, 0,
                                  &connect_funcs, &io_funcs, &dev_attr, &perms_set);
    printf("[spike] secpol_resmgr_attach(%s) id=%d perms_set_by_policy=%d\n", path, id, (int)perms_set);
#else
    int id = resmgr_attach(dpp, &rattr, path, _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &dev_attr);
    printf("[spike] resmgr_attach(%s) id=%d\n", path, id);
#endif
    if (id == -1) {
        perror("attach");
        return EXIT_FAILURE;
    }
    fflush(stdout);

    resmgr_context_t *ctp = resmgr_context_alloc(dpp);
    if (ctp == NULL) {
        perror("resmgr_context_alloc");
        return EXIT_FAILURE;
    }

    for (;;) {
        if (resmgr_block(ctp) == NULL) {
            perror("resmgr_block");
            return EXIT_FAILURE;
        }
        resmgr_handler(ctp);
    }
}
