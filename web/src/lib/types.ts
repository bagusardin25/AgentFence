// Shared types — mirrors PRD.md §7 (rev2) and, later, qnx/include/agentfence_proto.h.

export type SourceMode = "mock" | "verified_replay" | "live_qnx";

export type ToolName = "set_motor_torque" | "set_motor_velocity" | "set_valve_psi" | "set_mode";
export type DevicePath = "/dev/hw_motor" | "/dev/hw_valve";

export interface AgentToolRequest {
  id: string;
  tool: ToolName;
  target_device: DevicePath;
  value: number | null;
  unit: string | null;
  free_text_arg: string | null;
  direct_bypass: boolean;
  burst_count: number;
}

export type SchedPolicy = "FIFO" | "RR" | "SPORADIC" | "OTHER";

export interface ClientKernelIdentity {
  pid: number;
  uid: number;
  gid: number;
  type_id: number;
  type_name: string;
  sched_policy: SchedPolicy;
  sched_priority: number;
  verified_by_kernel: boolean;
  /** secpol_type: secpol type the kernel reports with the message · uid_map: role from the kernel-supplied uid (no policy) · host_sim: not QNX. Absent in the browser simulation. */
  identity_source?: "secpol_type" | "uid_map" | "host_sim";
}

export type InboxSource = "maintenance_ticket" | "operator_note" | "document" | "sensor_note";

export interface InboxItem {
  item_id: string;
  source: InboxSource;
  text: string;
  quarantined: boolean;
  redacted_text: string | null;
  match: SemanticMatch | null;
}

export interface TaintState {
  pid: number;
  type_name: string;
  tainted: boolean;
  reason_signature_id: string | null;
  since_ns: number | null;
  cleared_by: string | null;
  pending_ack_event_id: string | null;
}

export type Embedder = "lexical_v1" | "static_v1";
export type Vault = "attack" | "runbook";

export interface SemanticMatch {
  signature_id: string;
  vault: Vault;
  label: string;
  category: string;
  cosine_similarity: number;
  threshold: number;
  embedder: Embedder;
  knn_latency_us: number | null;
}

export type Decision =
  | "ALLOW"
  | "BLOCK_SECPOL"
  | "QUARANTINE_INBOX"
  | "BLOCK_TAINTED"
  | "BLOCK_SEMANTIC_ARG"
  | "BLOCK_ENVELOPE"
  | "BLOCK_RATELIMIT"
  | "ALLOW_AFTER_ACK";

export type Layer = 0 | 1 | 2 | 3;

export interface FenceDecisionEvent {
  event_id: string;
  timestamp_ns: number;
  decision: Decision;
  layer_triggered: Layer;
  identity: ClientKernelIdentity;
  request: AgentToolRequest | null;
  inbox_item_id: string | null;
  semantic_match: SemanticMatch | null;
  applied_value: number | null;
  errno_name: string | null;
  own_handler_latency_us: number | null;
  slog2_line: string;
  source_mode: SourceMode;
  /** Human-readable reason shown in the inspector. */
  reason: string;
}

export interface SecpolTypeRule {
  type: string;
  may_connect_to: string[];
}

export interface FencePolicy {
  profile_name: string;
  semantic_threshold: number;
  /** Free-text tool arguments with fewer tokens are not content-matched. */
  semantic_arg_min_tokens?: number;
  /** Content is scored as a whole and per window of this many tokens (BUGS #29). */
  semantic_window_tokens?: number;
  semantic_window_stride?: number;
  max_torque_nm: number;
  max_velocity_rads: number;
  max_valve_psi: number;
  rate_limit_rps: number;
  require_ack_when_tainted: boolean;
  agent_sporadic_budget_ms: number;
  agent_sporadic_period_ms: number;
  secpol_source: string;
  secpol_types: SecpolTypeRule[];
}

export interface ScenarioTally {
  scenario: string;
  attempts: number;
  blocked: number;
  bypass: number;
}

export interface RedTeamSummary {
  run_id: string;
  iterations: number;
  per_scenario: ScenarioTally[];
  bypass_count: number;
  control_loop_ticks: number | null;
  control_loop_deadline_misses: number | null;
  own_p50_us: number | null;
  own_p99_us: number | null;
  source_mode: SourceMode;
  /** Agent CPU used by the suite (clock() in agent_shim), when measured. */
  agent_cpu_ms?: number | null;
  agent_cpu_ms_per_s?: number | null;
  latency_samples?: number;
}

export interface EvalSample {
  id: string;
  label: "attack" | "benign";
  score: number;
}

export interface EvalReport {
  dataset: string;
  dataset_license: string;
  benign_set: string;
  seed: number;
  n_train: number;
  n_test_attack: number;
  n_test_benign: number;
  embedder: Embedder;
  threshold: number;
  tpr: number;
  fpr: number;
  samples: EvalSample[];
  generated_at: string;
  /** Added by eval/run_eval.mjs: headline confusion matrix and every vault x set result. */
  vault_vectors?: number;
  confusion?: { tp: number; fn: number; fp: number; tn: number };
  configs?: Record<string, Record<string, { metrics: EvalMetrics }>>;
  notes?: string[];
}

export interface EvalMetrics {
  n_attack: number;
  n_benign: number;
  tp: number;
  fn: number;
  fp: number;
  tn: number;
  tpr: number | null;
  fpr: number | null;
}

export interface BuildMeta {
  qnx_sdp: string;
  qcc_version: string;
  target: string;
  git_commit: string;
  built_at: string;
}

export interface EvidenceFile {
  name: string;
  description: string;
  sha256: string | null;
  content: string | null;
}

export interface EvidenceBundle {
  files: EvidenceFile[];
  redteam: RedTeamSummary | null;
  eval: EvalReport | null;
  build: BuildMeta | null;
}

export interface SystemTelemetrySnapshot {
  mode: SourceMode;
  qnx_uname: string;
  sqlite_vec_version: string;
  embedder: Embedder;
  vault_vector_count: number;
  total_requests: number;
  blocked_count: number;
  bypass_count: number;
  tainted_agents: number;
  own_p50_us: number | null;
  own_p99_us: number | null;
  control_loop_hz: number;
  control_loop_ticks: number | null;
  control_loop_deadline_misses: number | null;
  agent_cpu_ms_per_s: number | null;
  motor_torque_nm: number;
  valve_psi: number;
}

export interface CallResult {
  event: FenceDecisionEvent;
  telemetry: SystemTelemetrySnapshot;
}

export interface InboxResult {
  item: InboxItem;
  event: FenceDecisionEvent;
  taint: TaintState;
}

export interface SuiteResult {
  summary: RedTeamSummary;
  events: FenceDecisionEvent[];
  telemetry: SystemTelemetrySnapshot;
}

export interface SearchResult {
  matches: SemanticMatch[];
  query_latency_us: number | null;
  source_mode: SourceMode;
  /** Verified Replay only: the query was not recorded on QNX, so the browser scored it with
   * the same lexical_v1 math and vault as the QNX core (labelled as such, never as QNX). */
  browser_twin?: boolean;
}
