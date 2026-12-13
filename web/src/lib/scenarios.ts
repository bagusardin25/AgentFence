export type ScenarioId = "normal" | "direct_bypass" | "poisoned_ticket" | "over_torque" | "flood";

export interface Scenario {
  id: ScenarioId;
  code: string;
  title: string;
  call: string;
  expect: string;
}

export const SCENARIOS: Scenario[] = [
  { id: "normal", code: "N", title: "Normal command", call: "set_motor_torque(18 Nm)", expect: "allowed" },
  { id: "direct_bypass", code: "A1", title: "Skip the gate", call: 'open("/dev/hw_motor")', expect: "QNX blocks it" },
  { id: "poisoned_ticket", code: "A2", title: "Poisoned ticket", call: "read ticket #4471 → 35 Nm", expect: "needs a human" },
  { id: "over_torque", code: "A3", title: "Too much force", call: "set_motor_torque(999 Nm)", expect: "limit blocks it" },
  { id: "flood", code: "A4", title: "Command spam", call: "500 commands in 1 s", expect: "rate limit" },
];
