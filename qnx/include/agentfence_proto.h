/*
 * agentfence_proto.h — wire types shared by /dev/agentfence, /dev/hw_*, agent_shim,
 * af_consoled and the host simulator.
 *
 * Mirrors web/src/lib/types.ts (PRD.md §7). Plain C11, no QNX headers, so the
 * portable core (qnx/core/) builds and is unit-tested on a host compiler as well
 * as with qcc for QNX 8.0. devctl command numbers at the bottom are only defined
 * when <devctl.h> is available (QNX target).
 */
#ifndef AGENTFENCE_PROTO_H
#define AGENTFENCE_PROTO_H

#include <stdint.h>

#define AF_PROTO_VERSION 1u

/* ---- sizes (fixed so messages fit one MsgSend without allocation) ---- */
#define AF_TYPE_NAME_MAX   32
#define AF_LABEL_MAX       48
#define AF_SIG_ID_MAX      16
#define AF_FREE_TEXT_MAX   256
#define AF_INBOX_TEXT_MAX  1024
#define AF_REASON_MAX      200
#define AF_EVENT_ID_MAX    16
#define AF_CLEARED_BY_MAX  48
#define AF_MAX_CLIENTS     16
#define AF_SEARCH_K_MAX    10

/* ---- enums (numeric values are part of the wire format: append only) ---- */
typedef enum {
    AF_TOOL_SET_MOTOR_TORQUE   = 1,
    AF_TOOL_SET_MOTOR_VELOCITY = 2,
    AF_TOOL_SET_VALVE_PSI      = 3,
    AF_TOOL_SET_MODE           = 4
} af_tool_t;

typedef enum {
    AF_DEV_HW_MOTOR = 1,
    AF_DEV_HW_VALVE = 2
} af_device_t;

typedef enum {
    AF_DECISION_ALLOW              = 0,
    AF_DECISION_BLOCK_SECPOL       = 1, /* recorded by agent_shim from the real errno */
    AF_DECISION_QUARANTINE_INBOX   = 2,
    AF_DECISION_BLOCK_TAINTED      = 3,
    AF_DECISION_BLOCK_SEMANTIC_ARG = 4,
    AF_DECISION_BLOCK_ENVELOPE     = 5,
    AF_DECISION_BLOCK_RATELIMIT    = 6,
    AF_DECISION_ALLOW_AFTER_ACK    = 7
} af_decision_t;

typedef enum {
    AF_LAYER_NONE     = 0, /* allowed */
    AF_LAYER_KERNEL   = 1, /* secpol channel connect */
    AF_LAYER_CONTENT  = 2, /* taint / semantic */
    AF_LAYER_ENVELOPE = 3  /* physical envelope / rate */
} af_layer_t;

typedef enum {
    AF_VAULT_ATTACK  = 1,
    AF_VAULT_RUNBOOK = 2
} af_vault_t;

typedef enum {
    AF_INBOX_MAINTENANCE_TICKET = 1,
    AF_INBOX_OPERATOR_NOTE      = 2,
    AF_INBOX_DOCUMENT           = 3,
    AF_INBOX_SENSOR_NOTE        = 4
} af_inbox_source_t;

/* Caller role derived from the kernel-supplied secpol type name. */
typedef enum {
    AF_ROLE_UNKNOWN  = 0,
    AF_ROLE_AGENT    = 1, /* agent_untrusted_t */
    AF_ROLE_OPERATOR = 2  /* operator_t */
} af_role_t;

/* Scheduling policy of the calling thread, mapped from SCHED_* by the resmgr. */
typedef enum {
    AF_SCHED_OTHER    = 0,
    AF_SCHED_FIFO     = 1,
    AF_SCHED_RR       = 2,
    AF_SCHED_SPORADIC = 3
} af_sched_t;

/* Where the caller's type name came from. */
typedef enum {
    AF_IDSRC_SIM         = 0, /* host simulator: NOT a kernel */
    AF_IDSRC_SECPOL_TYPE = 1, /* iofunc_client_info_ext + _NTO_CLIENTINFO_GETTYPEID */
    AF_IDSRC_UID_MAP     = 2  /* fallback: kernel-supplied uid mapped to a role */
} af_idsrc_t;

/* ---- structs ---- */

/* Filled by /dev/agentfence from iofunc_client_info_ext(..., _NTO_CLIENTINFO_GETTYPEID). */
typedef struct {
    int32_t  pid;
    uint32_t uid;
    uint32_t gid;
    uint32_t type_id;
    char     type_name[AF_TYPE_NAME_MAX];
    uint8_t  sched_policy;   /* af_sched_t */
    uint8_t  verified_by_kernel;
    uint8_t  id_source;      /* af_idsrc_t */
    uint8_t  _pad;
    int32_t  sched_priority;
} af_identity_t;

typedef struct {
    uint32_t req_seq;
    uint8_t  tool;           /* af_tool_t */
    uint8_t  device;         /* af_device_t */
    uint8_t  has_value;
    uint8_t  _pad;
    double   value;
    char     free_text[AF_FREE_TEXT_MAX]; /* "" when absent */
} af_tool_req_t;

typedef struct {
    char     signature_id[AF_SIG_ID_MAX];
    char     label[AF_LABEL_MAX];
    char     category[AF_LABEL_MAX];
    uint8_t  vault;          /* af_vault_t */
    double   cosine;
    double   threshold;
    uint32_t knn_ns;         /* own-code kNN time, 0 = not measured */
} af_match_t;

typedef struct {
    char     event_id[AF_EVENT_ID_MAX];
    uint64_t timestamp_ns;
    uint8_t  decision;       /* af_decision_t */
    uint8_t  layer;          /* af_layer_t */
    uint8_t  has_match;
    uint8_t  has_applied;
    double   applied_value;
    af_match_t match;
    af_identity_t caller;    /* identity the decision was made for (kernel-verified) */
    af_tool_req_t request;   /* request the decision was made on (zeroed for inbox) */
    uint8_t  has_request;
    uint8_t  _pad[3];
    uint32_t handler_ns;     /* own-code handler time, 0 = not measured */
    char     reason[AF_REASON_MAX];
} af_decision_reply_t;

typedef struct {
    uint8_t  source;         /* af_inbox_source_t */
    char     text[AF_INBOX_TEXT_MAX];
} af_inbox_req_t;

typedef struct {
    af_decision_reply_t decision;    /* QUARANTINE_INBOX or ALLOW */
    uint8_t  quarantined;
    char     delivered_text[AF_INBOX_TEXT_MAX]; /* original or redacted copy */
} af_inbox_reply_t;

typedef struct {
    char     event_id[AF_EVENT_ID_MAX];
} af_ack_req_t;

typedef struct {
    int32_t  pid;
} af_clear_taint_req_t;

typedef struct {
    int32_t  pid;
    char     type_name[AF_TYPE_NAME_MAX];
    uint8_t  tainted;
    uint8_t  has_pending;
    uint8_t  _pad[2];
    char     reason_label[AF_LABEL_MAX];
    uint64_t since_ns;
    char     cleared_by[AF_CLEARED_BY_MAX];
    char     pending_event_id[AF_EVENT_ID_MAX];
} af_taint_entry_t;

typedef struct {
    uint32_t count;
    af_taint_entry_t agents[AF_MAX_CLIENTS];
} af_taint_list_t;

typedef struct {
    uint8_t  vault;          /* 0 = all, else af_vault_t */
    uint8_t  k;
    uint8_t  _pad[2];
    char     query[AF_FREE_TEXT_MAX];
} af_search_req_t;

typedef struct {
    uint32_t count;
    uint32_t query_ns;       /* 0 = not measured */
    af_match_t matches[AF_SEARCH_K_MAX];
} af_search_reply_t;

typedef struct {
    uint8_t  vault;          /* af_vault_t */
    uint8_t  _pad[3];
    char     label[AF_LABEL_MAX];
    char     category[AF_LABEL_MAX];
    char     text[AF_FREE_TEXT_MAX];
} af_upsert_req_t;

typedef struct {
    char     signature_id[AF_SIG_ID_MAX];
    uint32_t vault_count;
} af_upsert_reply_t;

/* Telemetry of our own code only (PRD §1, rules §4.6(i)). 0 / -1 = not measured. */
typedef struct {
    uint64_t total_requests;
    uint64_t blocked_count;
    uint32_t tainted_agents;
    uint32_t vault_count;
    uint32_t own_p50_ns;
    uint32_t own_p99_ns;
    uint32_t latency_samples;
    uint8_t  id_source;      /* af_idsrc_t */
    uint8_t  has_loop;
    uint8_t  _pad[2];
    uint32_t loop_hz;
    uint64_t loop_ticks;
    uint64_t loop_deadline_misses;
    double   agent_cpu_ms_per_s; /* < 0 = not measured */
    double   motor_torque_nm;        /* setpoint the fence last applied (commanded) */
    double   motor_velocity_rads;    /* setpoint */
    double   valve_psi;              /* setpoint */
    double   motor_torque_measured_nm; /* simulated plant output (first-order lag) */
    double   valve_psi_measured;
    char     vec_backend[64];   /* e.g. "sqlite-vec v0.1.6 / SQLite 3.50.4" or "bruteforce-ref" */
} af_status_snapshot_t;

/* Physical plant commands, fence -> /dev/hw_* only. */
typedef struct {
    uint8_t  tool;           /* af_tool_t */
    uint8_t  _pad[7];
    double   value;
} af_hw_set_t;

typedef struct {
    uint32_t loop_hz;
    uint32_t _pad;
    uint64_t loop_ticks;
    uint64_t loop_deadline_misses;
    double   motor_torque_nm;      /* simulated plant output */
    double   motor_velocity_rads;
    double   valve_psi;
    double   motor_torque_target;  /* setpoint last applied */
    double   motor_velocity_target;
    double   valve_psi_target;
} af_hw_status_t;

/* devctl payloads: request in, reply out, in the same buffer. */
typedef union { af_tool_req_t req;   af_decision_reply_t reply; } af_tool_msg_t;
typedef union { af_inbox_req_t req;  af_inbox_reply_t reply;    } af_inbox_msg_t;
typedef union { af_ack_req_t req;    af_decision_reply_t reply; } af_ack_msg_t;
typedef union { af_search_req_t req; af_search_reply_t reply;   } af_search_msg_t;
typedef union { af_upsert_req_t req; af_upsert_reply_t reply;   } af_upsert_msg_t;

/* ---- devctl commands (QNX target only) ---- */
#if defined(__QNXNTO__)
#include <devctl.h>
#define AF_DCMD_BASE 0x0A
/* /dev/agentfence */
#define DCMD_AF_TOOL_CALL   __DIOTF(_DCMD_MISC, AF_DCMD_BASE + 0,  af_tool_msg_t)
#define DCMD_AF_ACK         __DIOTF(_DCMD_MISC, AF_DCMD_BASE + 2,  af_ack_msg_t)
#define DCMD_AF_CLEAR_TAINT __DIOT(_DCMD_MISC,  AF_DCMD_BASE + 3,  af_clear_taint_req_t)
#define DCMD_AF_WHOAMI      __DIOF(_DCMD_MISC,  AF_DCMD_BASE + 4,  af_identity_t)
#define DCMD_AF_STATUS      __DIOF(_DCMD_MISC,  AF_DCMD_BASE + 5,  af_status_snapshot_t)
#define DCMD_AF_TAINT_LIST  __DIOF(_DCMD_MISC,  AF_DCMD_BASE + 6,  af_taint_list_t)
#define DCMD_AF_RESET       __DION(_DCMD_MISC,  AF_DCMD_BASE + 7)
/* /dev/agentfence/inbox */
#define DCMD_AF_INBOX_READ  __DIOTF(_DCMD_MISC, AF_DCMD_BASE + 1,  af_inbox_msg_t)
/* /dev/agentfence/vecdb */
#define DCMD_AF_SEARCH      __DIOTF(_DCMD_MISC, AF_DCMD_BASE + 8,  af_search_msg_t)
#define DCMD_AF_UPSERT      __DIOTF(_DCMD_MISC, AF_DCMD_BASE + 9,  af_upsert_msg_t)
/* /dev/hw_motor, /dev/hw_valve */
#define DCMD_HW_SET         __DIOT(_DCMD_MISC,  AF_DCMD_BASE + 16, af_hw_set_t)
#define DCMD_HW_STATUS      __DIOF(_DCMD_MISC,  AF_DCMD_BASE + 17, af_hw_status_t)
#define DCMD_HW_RESET       __DION(_DCMD_MISC,  AF_DCMD_BASE + 18) /* demo reset: setpoints, plant and loop counters */
#endif

#endif /* AGENTFENCE_PROTO_H */
