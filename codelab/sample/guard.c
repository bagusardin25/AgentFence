/*
 * guard.c - a tiny resource manager that guards one setpoint at /dev/guard.
 * QNX 8.0, built with: qcc -Vgcc_ntox86_64 ... -lsecpol -lslog2
 *
 *   on -T guard_t ./guard [policy-file]
 *
 * Two layers decide what a client may do:
 *   1. The kernel, from the security policy (guard.pol): a process whose type has
 *      no "channel connect" rule to guard_t cannot open /dev/guard at all. Its
 *      messages never reach this process.
 *   2. This server, from the caller's type that the kernel puts in the info of
 *      every message (ctp->info.type_id): any connected type may GET, only
 *      operator_t may SET.
 * Every decision is written to slog2 (slog2info -b guard).
 */
#include <errno.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/neutrino.h>
#include <sys/resmgr.h>
#include <sys/slog2.h>
#include <secpol/secpol.h>

#include "guard.h"

static resmgr_connect_funcs_t connect_funcs;
static resmgr_io_funcs_t io_funcs;
static iofunc_attr_t guard_attr;
static slog2_buffer_t audit_log;
static uint32_t operator_type; /* type id of operator_t, looked up once at start */
static int32_t setpoint_rpm;
static guard_msg_t reply;      /* static: it is sent after guard_devctl() returns */

/* The caller's type name, from the policy file opened in main(). */
static const char *type_name(uint32_t id)
{
    const char *name = secpol_get_type_name(NULL, id);
    return name ? name : "(unnamed)";
}

static void audit(resmgr_context_t *ctp, const char *verdict, const char *cmd, const char *why)
{
    slog2f(audit_log, 0, SLOG2_INFO, "%s %s pid=%d type=%s %s", verdict, cmd,
           (int)ctp->info.pid, type_name(ctp->info.type_id), why);
}

static int guard_devctl(resmgr_context_t *ctp, io_devctl_t *msg, RESMGR_OCB_T *ocb)
{
    int status = iofunc_devctl_default(ctp, msg, ocb);
    if (status != _RESMGR_DEFAULT) return status;

    /* Never trust msg->i.nbytes: ctp->size is the number of bytes that really
     * arrived. First the header, then (for SET) the whole body. */
    if (ctp->size < sizeof msg->i) return EBADMSG;
    const bool is_set = msg->i.dcmd == DCMD_GUARD_SET;
    if (!is_set && msg->i.dcmd != DCMD_GUARD_GET) return ENOSYS;
    const char *cmd = is_set ? "SET" : "GET";

    /* The access mode the client opened the file with: GET needs read, SET write. */
    const iofunc_ocb_t *o = (const iofunc_ocb_t *)ocb;
    if (!(o->ioflag & (is_set ? _IO_FLAG_WR : _IO_FLAG_RD))) {
        audit(ctp, "DENY", cmd, "reason=wrong-open-mode");
        return EBADF;
    }

    int32_t rpm = setpoint_rpm;
    if (is_set) {
        if (ctp->size < sizeof msg->i + sizeof(guard_msg_t)) {
            audit(ctp, "DENY", cmd, "reason=short-message");
            return EBADMSG;
        }
        /* The caller's type, filled in by the kernel: the client cannot forge it. */
        if (ctp->info.type_id != operator_type) {
            audit(ctp, "DENY", cmd, "reason=not-operator_t");
            return EACCES;
        }
        const guard_msg_t *in = _DEVCTL_DATA(msg->i);
        rpm = in->rpm;
        if (rpm < 0 || rpm > GUARD_MAX_RPM) {
            audit(ctp, "DENY", cmd, "reason=out-of-range");
            return EINVAL;
        }
    }

    /* The reply must fit the caller's reply buffer. Check it BEFORE acting: a
     * client must never get an error for a SET that was carried out. */
    if ((size_t)ctp->info.dstmsglen < sizeof msg->o + sizeof reply) {
        audit(ctp, "DENY", cmd, "reason=reply-buffer-too-small");
        return EMSGSIZE;
    }

    char why[48];
    if (is_set) {
        snprintf(why, sizeof why, "rpm=%d->%d", (int)setpoint_rpm, (int)rpm);
        setpoint_rpm = rpm;
    } else {
        snprintf(why, sizeof why, "rpm=%d", (int)rpm);
    }
    audit(ctp, "ALLOW", cmd, why);

    memset(&reply, 0, sizeof reply);
    reply.rpm = setpoint_rpm;
    reply.caller_pid = ctp->info.pid;
    reply.caller_type_id = ctp->info.type_id;
    strlcpy(reply.caller_type, type_name(ctp->info.type_id), sizeof reply.caller_type);
    memset(&msg->o, 0, sizeof msg->o);
    msg->o.nbytes = sizeof reply;
    SETIOV(&ctp->iov[0], &msg->o, sizeof msg->o);
    SETIOV(&ctp->iov[1], &reply, sizeof reply);
    return _RESMGR_NPARTS(2);
}

int main(int argc, char **argv)
{
    const char *policy = argc > 1 ? argv[1] : NULL; /* NULL: /proc/boot/secpol.bin */

    /* No audit trail, no service. */
    slog2_buffer_set_config_t cfg;
    memset(&cfg, 0, sizeof cfg);
    cfg.buffer_set_name = "guard";
    cfg.num_buffers = 1;
    cfg.verbosity_level = SLOG2_INFO;
    cfg.buffer_config[0].buffer_name = "audit";
    cfg.buffer_config[0].num_pages = 4;
    if (slog2_register(&cfg, &audit_log, 0) == -1) {
        perror("guard: slog2_register");
        return EXIT_FAILURE;
    }

    /* Open the policy once as the default handle, so that every later
     * secpol_get_type_name(NULL, ...) call can use it. */
    if (secpol_open(policy, SECPOL_USE_AS_DEFAULT) == NULL) {
        fprintf(stderr, "guard: secpol_open(%s): %s\n", policy ? policy : SECPOL_DEFAULT_POLICY_FILE,
                strerror(errno));
        return EXIT_FAILURE;
    }
    operator_type = secpol_get_type_id(NULL, "operator_t");
    if (operator_type == SECPOL_INVALID_TYPE) {
        fprintf(stderr, "guard: the policy has no type operator_t\n");
        return EXIT_FAILURE;
    }

    dispatch_t *dpp = dispatch_create();
    if (dpp == NULL) {
        perror("guard: dispatch_create");
        return EXIT_FAILURE;
    }
    resmgr_attr_t rattr;
    memset(&rattr, 0, sizeof rattr);
    rattr.nparts_max = 2;
    rattr.msg_max_size = sizeof(io_devctl_t) + sizeof(guard_msg_t);

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.devctl = guard_devctl;
    iofunc_attr_init(&guard_attr, S_IFCHR | 0666, NULL, NULL);

    /* Like resmgr_attach(), but a mount_point rule in the policy can also set
     * the path's owner, permissions and ACLs. Whether guard_t may attach this
     * path at all is decided by the policy's allow_attach rule. */
    bool perms_set = false;
    if (secpol_resmgr_attach(NULL, dpp, &rattr, GUARD_PATH, _FTYPE_ANY, 0, &connect_funcs,
                             &io_funcs, &guard_attr, &perms_set) == -1) {
        perror("guard: secpol_resmgr_attach");
        return EXIT_FAILURE;
    }
    printf("guard: %s ready, my type is %s, operator_t is type id %u\n", GUARD_PATH,
           type_name(secpol_type_id()), (unsigned)operator_type);
    fflush(stdout);
    slog2f(audit_log, 0, SLOG2_INFO, "START %s operator_t=%u", GUARD_PATH, (unsigned)operator_type);

    resmgr_context_t *ctp = resmgr_context_alloc(dpp);
    if (ctp == NULL) {
        perror("guard: resmgr_context_alloc");
        return EXIT_FAILURE;
    }
    for (;;) {
        if (resmgr_block(ctp) == NULL) {
            if (errno == EINTR) continue;
            perror("guard: resmgr_block");
            return EXIT_FAILURE;
        }
        resmgr_handler(ctp);
    }
}
