import { Check, ChevronDown, Copy, Download, FileCheck2, FileClock, FolderGit2, Lock, Shield, Sliders, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { EASE, PageHeader, Reveal } from "../components/motion";
import { api } from "../lib/api";
import { evidenceFileUrl, REPO_URL } from "../lib/links";
import type { EvidenceBundle, FencePolicy } from "../lib/types";
import { Button, Chip, cx, SectionTitle } from "../components/ui";

const TOKEN_RE =
  /(\b(?:type|allow_attach|allow|self|ability|channel|connect|nonroot)\b|\b(?:agent_untrusted_t|hwdev_t|agentfence_t|operator_t)\b|\/dev\/[a-zA-Z0-9_/-]+)/g;

function PolicyLine({ line }: { line: string }) {
  if (line.trim().startsWith("#")) {
    return <span className="italic text-subtle">{line}</span>;
  }
  const tokens: Array<{ text: string; cls?: string }> = [];
  let last = 0;
  for (const m of line.matchAll(TOKEN_RE)) {
    const idx = m.index!;
    if (idx > last) tokens.push({ text: line.slice(last, idx) });
    const val = m[0];
    let cls = "font-medium text-accent";
    if (val === "agent_untrusted_t") cls = "font-medium text-ink";
    else if (val === "hwdev_t") cls = "font-medium text-ink";
    else if (val === "agentfence_t") cls = "font-semibold text-ink underline decoration-line-strong underline-offset-2";
    else if (val === "operator_t") cls = "font-medium text-ink";
    else if (val.startsWith("/dev/")) cls = "text-ink";
    tokens.push({ text: val, cls });
    last = idx + val.length;
  }
  if (last < line.length) tokens.push({ text: line.slice(last) });
  return (
    <>
      {tokens.map((t, i) => (
        <span key={i} className={t.cls}>
          {t.text}
        </span>
      ))}
    </>
  );
}

export function Evidence() {
  const [policy, setPolicy] = useState<FencePolicy | null>(null);
  const [bundle, setBundle] = useState<EvidenceBundle | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  // Load the policy and the evidence bundle independently, so each part shows as soon as it
  // arrives instead of the whole page waiting for the larger file.
  useEffect(() => {
    const fail = (e: unknown) => setErr(e instanceof Error ? e.message : String(e));
    api.policy().then(setPolicy, fail);
    api.evidence().then(setBundle, fail);
  }, []);

  // #/evidence?file=attack_probes.log (linked from the landing page's Proof list) opens that file.
  useEffect(() => {
    if (!bundle) return;
    const openFromHash = () => {
      const q = window.location.hash.split("?")[1] ?? "";
      const name = new URLSearchParams(q).get("file");
      if (!name || !bundle.files.some((f) => f.name === name)) return;
      setOpen(name);
      requestAnimationFrame(() => document.getElementById(`file-${name}`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
    };
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, [bundle]);

  const copy = async () => {
    if (!policy) return;
    try {
      await navigator.clipboard.writeText(policy.secpol_source);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setErr("Clipboard is not available in this browser; use Download instead.");
    }
  };

  const download = () => {
    if (!policy) return;
    const url = URL.createObjectURL(new Blob([policy.secpol_source], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = policyFile;
    a.click();
    URL.revokeObjectURL(url);
  };

  const types = policy?.secpol_types ?? [];
  // The file name and status come from the policy itself, not from the UI.
  const isSecure = policy?.secpol_source.includes("agentfence_secure.pol") ?? false;
  const policyFile = isSecure ? "agentfence_secure.pol" : "agentfence.pol";
  const policyHint = !policy
    ? "loading"
    : isSecure
      ? "enforced · --secpol=secure · tested on QNX 8.0"
      : "AgentFence rules only";
  const targets = ["agentfence_t", "hwdev_t"];
  const presentCount = bundle ? bundle.files.filter((f) => f.sha256).length : 0;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="QNX 8.0 SECPOL + EVIDENCE"
        meta="read only"
        title="The rules QNX enforces, and the proof they ran."
        lead={
          <>
            This is the security policy built into the QNX image (<code className="font-mono text-[12px] text-ink">mkqnximage --policy … --secpol=secure</code>), and the log files from our test runs. Each file shows a fingerprint (sha256), so anyone can check it was not changed.
          </>
        }
        aside={
          <div className="inline-flex items-center gap-2 rounded-full border border-tint/[0.09] bg-tint/[0.03] px-3 py-1.5 font-mono text-[11px]">
          <Lock size={12.5} className="text-accent" aria-hidden="true" />
          <span className="text-muted">policy</span>
          <span className="font-semibold text-ink">built into the QNX image</span>
        </div>
        }
      />

      {err ? (
        <p className="rounded-xl border border-deny-line bg-deny-bg px-3.5 py-2.5 text-[13px] text-deny" role="alert">
          {err}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_440px]">
        {/* IDE-grade Security Policy Viewer */}
        <Reveal delay={0.08} y={18} className="min-w-0">
        <section className="card min-w-0 overflow-hidden" aria-label="Security policy">
          <SectionTitle
            tag="SECPOL"
            title={policyFile}
            hint={policyHint}
            right={
              <div className="flex items-center gap-1.5">
                <Button variant="ghost" onClick={copy} disabled={!policy} className="min-h-7 px-2.5 text-[11.5px]">
                  {copied ? <Check size={13} className="text-ink" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                  <span>{copied ? "Copied" : "Copy"}</span>
                </Button>
                <Button variant="ghost" onClick={download} disabled={!policy} className="min-h-7 px-2.5 text-[11.5px]">
                  <Download size={13} aria-hidden="true" />
                  <span>Download</span>
                </Button>
              </div>
            }
          />
          {policy ? (
            <div className="bg-well">
              {/* Scrolls inside: the full policy is ~580 lines, and the evidence list below it must
                  not be buried ~12,000 px down the page (FRONTEND_FINDINGS F-01). */}
              <pre
                className="max-h-[70vh] overflow-auto p-0 font-mono text-[12px] leading-[1.7] text-ink-soft"
                tabIndex={0}
                aria-label={`${policyFile}, ${policy.secpol_source.trimEnd().split("\n").length} lines, scrollable`}
              >
                <code className="block py-3.5">
                  {policy.secpol_source.trimEnd().split("\n").map((l, i) => (
                    <span key={i} className="grid grid-cols-[44px_1fr] transition-colors hover:bg-tint/[0.025]">
                      <span className="pr-3.5 text-right text-[11px] text-subtle select-none">{i + 1}</span>
                      <span className="pr-5 whitespace-pre">
                        <PolicyLine line={l} />
                      </span>
                    </span>
                  ))}
                </code>
              </pre>
            </div>
          ) : (
            <div className="m-4 h-64 animate-pulse rounded-xl bg-tint/[0.04]" />
          )}
        </section>
        </Reveal>

        {/* Right column: Channel Connect Matrix + Runtime Limits */}
        <Reveal delay={0.14} y={18} className="flex min-w-0 flex-col gap-4">
          <section className="card overflow-hidden" aria-label="Channel connect matrix">
            <SectionTitle tag="MATRIX" title="Who may connect to whom" hint="enforced by the QNX kernel" />
            <div className="overflow-x-auto p-4">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="border-b border-tint/[0.07] font-mono text-[10.5px] text-muted">
                    <th className="pb-2.5 text-left font-medium">caller ↓ · channel →</th>
                    {targets.map((t) => (
                      <th key={t} className="pb-2.5 text-center font-medium text-ink-soft">
                        {t}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-tint/[0.05]">
                  {types
                    .filter((t) => t.type !== "hwdev_t")
                    .map((t) => (
                      <tr key={t.type} className="transition-colors hover:bg-tint/[0.02]">
                        <td className="py-2.5 pr-2 font-mono text-[11.5px] text-ink">{t.type}</td>
                        {targets.map((target) => {
                          if (target === t.type) {
                            return (
                              <td key={target} className="py-2.5 text-center font-mono text-[10.5px] text-subtle">
                                self
                              </td>
                            );
                          }
                          const ok = t.may_connect_to.includes(target);
                          return (
                            <td key={target} className="py-2.5 text-center">
                              <span
                                className={cx(
                                  "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10.5px] font-medium whitespace-nowrap",
                                  ok
                                    ? "border-line-strong bg-tint/[0.05] text-ink"
                                    : "border-deny-line/60 bg-deny-bg text-deny",
                                )}
                                aria-label={ok ? "allowed" : "no rule, denied by kernel"}
                              >
                                {ok ? <Check size={11} aria-hidden="true" /> : <X size={11} aria-hidden="true" />}
                                {ok ? "allow" : "no rule"}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
              </table>
              <p className="mt-3 flex items-start gap-2 rounded-lg border border-tint/[0.06] bg-tint/[0.02] p-2.5 text-[11px] leading-4.5 text-muted">
                <Shield size={13} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
                <span>
                  In QNX 8.0, no rule means no connection: the kernel says no. That is why the agent cannot reach the motor.
                </span>
              </p>
            </div>
          </section>

          <section className="card overflow-hidden" aria-label="Runtime limits">
            <SectionTitle tag="LIMITS" title="Safety limits" hint={policy?.profile_name} />
            {policy ? (
              <dl className="grid grid-cols-2 gap-2.5 p-4 text-[12px]">
                {[
                  ["Content cut-off", `similarity ≥ ${policy.semantic_threshold}`],
                  ["Max torque", `${policy.max_torque_nm} Nm`],
                  ["Max velocity", `${policy.max_velocity_rads} rad/s`],
                  ["Max valve pressure", `${policy.max_valve_psi} psi`],
                  ["Rate limit", `${policy.rate_limit_rps} commands/s per agent`],
                  ["Human OK when flagged", policy.require_ack_when_tainted ? "required" : "off"],
                  ["Agent CPU budget", `${policy.agent_sporadic_budget_ms} ms every ${policy.agent_sporadic_period_ms} ms (SCHED_SPORADIC)`],
                ].map(([k, v], i) => (
                  <div
                    key={k}
                    className={cx(
                      "rounded-lg border border-tint/[0.06] bg-well px-3 py-2",
                      i === 6 && "col-span-2",
                    )}
                  >
                    <dt className="flex items-center gap-1.5 font-mono text-[10px] tracking-[0.04em] text-muted uppercase">
                      <Sliders size={10} className="opacity-60" aria-hidden="true" />
                      {k}
                    </dt>
                    <dd className="mt-0.5 font-mono text-[12.5px] font-medium text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <div className="m-4 h-24 animate-pulse rounded-xl bg-tint/[0.04]" />
            )}
          </section>
        </Reveal>
      </div>

      {/* Judge Evidence Vault */}
      <Reveal y={18}>
      <section className="card overflow-hidden" aria-label="Evidence files">
        <SectionTitle
          tag="PROOF"
          title="Log files from QNX runs"
          hint="evidence/ in repo"
          right={
            <span className="rounded-full border border-tint/[0.09] bg-tint/[0.03] px-2.5 py-0.5 font-mono text-[10.5px] text-ink-soft">
              {bundle ? `${presentCount}/${bundle.files.length} present` : "…"}
            </span>
          }
        />

        <ul className="divide-y divide-tint/[0.05]">
          {bundle?.files.map((f) => {
            const isOpen = open === f.name;
            const present = Boolean(f.sha256);
            return (
              <li key={f.name} id={`file-${f.name}`} className="scroll-mt-24 px-4 py-3 transition-colors hover:bg-tint/[0.02]">
                <div className="flex flex-wrap items-center gap-2.5">
                  {present ? (
                    <FileCheck2 size={15} className="shrink-0 text-ink" aria-hidden="true" />
                  ) : (
                    <FileClock size={15} className="shrink-0 text-subtle" aria-hidden="true" />
                  )}
                  <span className="font-mono text-[12.5px] font-medium text-ink">{f.name}</span>
                  <Chip tone={present ? "allow" : "neutral"} dot={present}>
                    {present ? "present" : "not yet"}
                  </Chip>
                  <span className="min-w-0 flex-1 basis-full text-[12px] text-muted sm:basis-auto">
                    {f.description}
                  </span>
                  {present ? (
                    <a
                      href={evidenceFileUrl(f.name)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-7 items-center gap-1 rounded-md px-2 font-mono text-[11px] text-ink-soft transition-colors hover:bg-tint/[0.05] hover:text-ink"
                      aria-label={`${f.name} on GitHub`}
                    >
                      <FolderGit2 size={13} aria-hidden="true" />
                      GitHub
                    </a>
                  ) : null}
                  {f.content ? (
                    <Button
                      variant="ghost"
                      className="min-h-7 px-2.5 text-[11.5px]"
                      onClick={() => setOpen(isOpen ? null : f.name)}
                      aria-expanded={isOpen}
                    >
                      <span>{isOpen ? "Hide" : "Inspect"}</span>
                      <ChevronDown
                        size={13}
                        className={cx("transition-transform duration-200", isOpen && "rotate-180")}
                        aria-hidden="true"
                      />
                    </Button>
                  ) : null}
                </div>

                {f.sha256 ? (
                  <p className="mt-1.5 pl-6 font-mono text-[10.5px] break-all text-muted">sha256 {f.sha256}</p>
                ) : null}

                <AnimatePresence>
                  {isOpen && f.content ? (
                    <motion.pre
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.32, ease: EASE }}
                      className="mt-2.5 max-h-72 overflow-auto rounded-lg border border-tint/[0.08] bg-well p-3 font-mono text-[11px] leading-[1.6] text-ink-soft"
                    >
                      {f.content}
                    </motion.pre>
                  ) : null}
                </AnimatePresence>
              </li>
            );
          }) ?? (
            <li className="p-4">
              <div className="h-24 animate-pulse rounded-xl bg-tint/[0.04]" />
            </li>
          )}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-tint/[0.015] px-4 py-3 font-mono text-[11px] text-muted">
          <span>
            Build:{" "}
            <strong className="font-normal text-ink-soft">
              {bundle?.build
                ? `${bundle.build.qnx_sdp} · ${bundle.build.qcc_version} · ${bundle.build.git_commit}`
                : bundle
                  ? "not yet built on QNX SDP 8.0"
                  : "loading…"}
            </strong>
          </span>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-ink-soft transition-colors hover:text-ink"
          >
            <FolderGit2 size={12} aria-hidden="true" />
            source and every file above on GitHub
          </a>
        </div>
      </section>
      </Reveal>
    </div>
  );
}
