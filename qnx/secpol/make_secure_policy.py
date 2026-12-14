#!/usr/bin/env python3
"""Build the --secpol=secure image policy for AgentFence (QNX SDP 8.0).

    python3 qnx/secpol/make_secure_policy.py \
        qnx/secpol/generated/develop_agentfence.policy.txt \
        qnx/secpol/generated/develop_agentfence.errors.txt \
        > qnx/secpol/agentfence_secure.pol

Inputs
  agentfence.pol        AgentFence's own types and rules (hand-written, reviewed).
  <policy.txt>          /dev/secpolgenerate/policy from a develop image: rules the rest
                        of the system (sshd, devb, io-sock, slogger2, ...) needs.
  <errors.txt>          /dev/secpolgenerate/errors: rules our own types were denied,
                        with secpolgenerate's suggested blocks at the end.

The secure policy must cover the whole system (spike E), so the generated system rules
are included. Our own types are held to an allow-list instead of being trusted to the
generator: agent_untrusted_t and operator_t may connect ONLY to agentfence_t, whatever
the develop run attempted (Attack 1 and the operator shell test both try /dev/hw_*), and
llm_t (the model process of scenario 6b) ONLY to the disk, devb_t.
Every rule dropped by that filter is reported on stderr and in the output header.
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ALLOWED_CONNECT = {
    "agent_untrusted_t": {"agentfence_t"},
    "operator_t": {"agentfence_t"},
    "llm_t": {"devb_t"},
}
# Types the generator saw connecting to the hardware only because the start script
# looked the devices up (waitfor/ls as root during the develop capture). Nothing but
# agentfence_t may reach hwdev_t, so these connections are dropped too (audit 13 Dec:
# every ssh root login, type user_root_t, could otherwise drive the motor directly).
DENIED_CONNECT = {
    "user_root_t": {"hwdev_t"},
}
# A type that may start another type (settypeid, here `on -T hwdev_t` from an ssh root
# login) must be allowed to gain that type's abilities. hwdev_t now has priority:64-70
# (control loop above the agent), which the develop capture never saw: secpolcompile
# refuses the policy unless user_root_t may gain "priority" as well.
GAIN_PRIV_EXTRA = {
    "user_root_t": ["priority"],
}
# llm_t (scenario 6b) came after the develop capture: an ssh root login (user_root_t) must
# be allowed to start it with `on -u 1003:1003 -T llm_t`, like the other AgentFence types.
SETTYPEID_EXTRA = {
    "user_root_t": ["llm_t"],
}
SPAWN_ID_RANGE = {
    "user_root_t": "1001-1003",
}
# Rules that name system types, so they must come after the generated declarations.
# "nonroot": abilities in a block without it are granted to uid 0 only, and af_llm runs as
# uid 1003 (found 14 Dec: without it llm_t got EPERM opening its own model file).
LATE_RULES = """# llm_t reads its model weights from the disk: its only channel (the prompt comes on stdin).
allow llm_t self:ability {
    nonroot
    channel_connect:devb_t
};
"""
BLOCK = re.compile(r"allow\s+(\w+)\s+self:ability\s*\{(.*?)\};", re.S)


def connect_allowed(type_name, target):
    if type_name in ALLOWED_CONNECT:
        return target in ALLOWED_CONNECT[type_name]
    return target not in DENIED_CONNECT.get(type_name, set())


def add_to_list(body, key, extra):
    if not extra:
        return body
    def repl(m):
        have = m.group(2).split(",")
        return m.group(1) + key + ":" + ",".join(have + [e for e in extra if e not in have])
    return re.sub(r"(\s*)" + key + r":([\w,]+)", repl, body)


def add_gain_priv(type_name, body):
    body = add_to_list(body, "gain_priv", GAIN_PRIV_EXTRA.get(type_name))
    body = add_to_list(body, "settypeid", SETTYPEID_EXTRA.get(type_name))
    rng = SPAWN_ID_RANGE.get(type_name)
    if rng:
        body = re.sub(r"(spawn_set[ug]id):1001-1002\b", r"\1:" + rng, body)
    return body


def filter_block(type_name, body, dropped):
    """Remove channel_connect targets our allow-list or deny-list forbids for this type."""
    body = add_gain_priv(type_name, body)
    if type_name not in ALLOWED_CONNECT and type_name not in DENIED_CONNECT:
        return body
    out = []
    for line in body.split("\n"):
        m = re.match(r"(\s*)channel_connect:([\w,]+)(.*)$", line)
        if not m:
            out.append(line)
            continue
        keep = [t for t in m.group(2).split(",") if connect_allowed(type_name, t)]
        for t in m.group(2).split(","):
            if not connect_allowed(type_name, t):
                dropped.append(f"{type_name} -> {t} (channel_connect)")
        if keep:
            out.append(f"{m.group(1)}channel_connect:{','.join(keep)}{m.group(3)}")
    return "\n".join(out)


def filter_text(text, dropped):
    def repl(m):
        body = filter_block(m.group(1), m.group(2), dropped)
        # a block left with only "nonroot" (or nothing) grants nothing: drop it
        if not [l for l in body.split("\n") if l.strip() and l.strip() != "nonroot"]:
            return f"# (block for {m.group(1)} removed: only forbidden rules)"
        return f"allow {m.group(1)} self:ability {{{body}}};"
    text = BLOCK.sub(repl, text)
    # explicit "allow A B:channel connect;" rules
    lines = []
    for line in text.split("\n"):
        m = re.match(r"\s*allow\s+(\w+)\s+(\w+)\s*:\s*channel\s+connect\s*;", line)
        if m and not connect_allowed(m.group(1), m.group(2)):
            dropped.append(f"{m.group(1)} -> {m.group(2)} (channel connect rule)")
            lines.append(f"# dropped by allow-list: {line.strip()}")
        else:
            lines.append(line)
    return "\n".join(lines)


def suggested_blocks(errors_text):
    start = errors_text.find("# === Rules for type")
    return errors_text[start:] if start >= 0 else ""


def main(argv):
    if len(argv) != 3:
        sys.exit(__doc__)
    sys.stdout.reconfigure(encoding="utf-8", newline="\n")  # same bytes on Windows and Linux
    own = (HERE / "agentfence.pol").read_text(encoding="utf-8")
    generated = Path(argv[1]).read_text(encoding="utf-8")
    suggestions = suggested_blocks(Path(argv[2]).read_text(encoding="utf-8"))

    dropped = []
    generated_f = filter_text(generated, dropped)
    suggestions_f = filter_text(suggestions, dropped)

    declares_default = re.search(r"^\s*type\s+default\s*;", generated, re.M)
    uses_default = re.search(r"\bdefault\b", generated)
    rule = "# " + "=" * 78
    parts = [
        "# agentfence_secure.pol — GENERATED by qnx/secpol/make_secure_policy.py. Do not edit;",
        "# edit qnx/secpol/agentfence.pol and re-run the develop capture instead.",
        "# Allow-list: agent_untrusted_t and operator_t may connect only to agentfence_t;",
        "# llm_t (the model process, scenario 6b) only to devb_t (the disk).",
        "# Deny-list: user_root_t (ssh root logins) may not connect to hwdev_t.",
        "# Rules dropped by the allow-list:",
        *(f"#   - {d}" for d in sorted(set(dropped))),
        "",
        own.rstrip(),
        "",
        rule,
        "# System rules recorded by secpolgenerate on the develop image",
        f"# ({Path(argv[1]).name}), filtered by the allow-list above.",
        rule,
        "type default;" if uses_default and not declares_default else "",
        generated_f.rstrip(),
        "",
        rule,
        "# AgentFence abilities that were denied on the develop image and are needed",
        f"# (suggested blocks from {Path(argv[2]).name}, filtered by the allow-list).",
        rule,
        suggestions_f.rstrip(),
        "",
        rule,
        "# AgentFence rules that name system types (after their declarations above).",
        rule,
        LATE_RULES.rstrip(),
        "",
    ]
    sys.stdout.write("\n".join(parts))
    for d in sorted(set(dropped)):
        print(f"dropped: {d}", file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv)
