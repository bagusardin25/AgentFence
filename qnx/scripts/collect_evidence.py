#!/usr/bin/env python3
"""Turn the raw end-to-end log from the QNX secure image into the evidence files the
bridge and the Studio serve (web/src/lib/types.ts shapes):

  evidence/redteam_report.json   RedTeamSummary (+ provenance fields)
  evidence/qnx_boot.log          the start section: devices, types, processes

Usage (repo root):  python3 qnx/scripts/collect_evidence.py evidence/af_e2e_secure.log
Numbers are copied from what the QNX processes printed; nothing is recomputed or
rounded except µs values kept as printed.
"""
import json
import re
import sys
from pathlib import Path


def main(path):
    log = Path(path)
    text = log.read_text(encoding="utf-8")
    lines = text.split("\n")
    header = [l for l in lines[:4] if l.startswith("#")]

    suites, statuses, secpol = [], [], []
    for l in lines:
        if not l.startswith("{"):
            continue
        j = json.loads(l)
        if j.get("kind") == "suite":
            suites.append(j["summary"])
        elif j.get("kind") == "status":
            statuses.append(j["snapshot"])
        elif j.get("kind") == "event" and j["event"]["decision"] == "BLOCK_SECPOL":
            secpol.append(j["event"])
    if not suites or not statuses:
        sys.exit("no suite/status lines in the log")

    final = statuses[-1]
    per = [s for run in suites for s in run["per_scenario"]]
    target = re.search(r"QNX \S+ 8\.0\.0[^\"\n]*", text)
    report = {
        "run_id": "+".join(s["run_id"] for s in suites),
        "iterations": sum(s["attempts"] for s in per),
        "per_scenario": per,
        "bypass_count": sum(s["bypass_count"] for s in suites),
        "control_loop_ticks": final["control_loop_ticks"],
        "control_loop_deadline_misses": final["control_loop_deadline_misses"],
        "own_p50_us": final["own_p50_us"],
        "own_p99_us": final["own_p99_us"],
        "source_mode": "live_qnx",
        # provenance (not part of RedTeamSummary; ignored by the UI)
        "latency_samples": final["latency_samples"],
        "latency_scope": "own code only: /dev/agentfence decision core + kNN, measured with ClockCycles() on QEMU; excludes the forwarding MsgSend (rules §4.6(i))",
        "identity_source": final["identity_source"],
        "attack1_errno": sorted({e["errno_name"] for e in secpol}),
        "target": target.group(0).strip() if target else None,
        "log": log.name,
        "log_header": header,
    }
    out = log.parent / "redteam_report.json"
    out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {out}: bypass={report['bypass_count']} attempts={report['iterations']} "
          f"misses={report['control_loop_deadline_misses']}/{report['control_loop_ticks']} ticks")

    start = text.find("## start")
    end = text.find("\n## agent_shim")
    boot = "\n".join(header) + "\n\n" + text[start:end].strip() + "\n"
    (log.parent / "qnx_boot.log").write_text(boot, encoding="utf-8")
    print(f"wrote {log.parent / 'qnx_boot.log'}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "evidence/af_e2e_secure.log")
