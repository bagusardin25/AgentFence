/*
 * guard.h - the /dev/guard protocol, shared by the server (guard.c) and the
 * client (guardctl.c). QNX 8.0.
 *
 * /dev/guard holds one value: the speed setpoint of a (pretend) motor. Any
 * client the policy lets in may read it; only an operator may change it.
 */
#ifndef GUARD_H
#define GUARD_H

#include <stdint.h>
#include <devctl.h>

#define GUARD_PATH    "/dev/guard"
#define GUARD_MAX_RPM 3000 /* the server refuses a setpoint above this */

/* One message body for both directions. The client fills in .rpm for SET; the
 * server always replies with the setpoint and with who it thinks the caller is. */
typedef struct {
    int32_t  rpm;             /* in (SET) and out: the setpoint */
    int32_t  caller_pid;      /* out: the caller's pid, as the kernel reported it */
    uint32_t caller_type_id;  /* out: the caller's secpol type id (ctp->info.type_id) */
    char     caller_type[32]; /* out: that type's name, from secpol_get_type_name() */
} guard_msg_t;

#define DCMD_GUARD_GET __DIOF(_DCMD_MISC, 0x47, guard_msg_t)  /* server -> client */
#define DCMD_GUARD_SET __DIOTF(_DCMD_MISC, 0x48, guard_msg_t) /* both ways */

#endif
