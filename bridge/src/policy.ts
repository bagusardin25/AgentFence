// Reads the secpol policy that is compiled into the QNX image and derives the
// "type -> may connect to" table shown on Screen 3. Read-only by design (PRD §4 Won't).
import { readFile } from "node:fs/promises";
import type { SecpolTypeRule } from "../../web/src/lib/types.ts";

/** Source of the image policy; the type table comes from AgentFence's own rules. */
export async function readSecpol(path: string, ownPath = path): Promise<{ source: string; types: SecpolTypeRule[] }> {
  const read = async (p: string) => {
    try {
      return await readFile(p, "utf8");
    } catch {
      return null;
    }
  };
  const source = (await read(path)) ?? (await read(ownPath));
  if (source === null) return { source: `# ${path} not found — policy not written yet`, types: [] };
  return { source, types: parseSecpol((await read(ownPath)) ?? source) };
}

export function parseSecpol(source: string): SecpolTypeRule[] {
  const types = new Map<string, Set<string>>();
  const ensure = (t: string) => {
    if (!types.has(t)) types.set(t, new Set());
    return types.get(t)!;
  };
  for (const raw of source.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    let m = /^type\s+([A-Za-z0-9_]+)\s*;/.exec(line);
    if (m) {
      ensure(m[1]);
      continue;
    }
    m = /^allow\s+([A-Za-z0-9_]+)\s+([A-Za-z0-9_]+)\s*:\s*channel\s+connect\s*;/.exec(line);
    if (m) ensure(m[1]).add(m[2]);
  }
  return [...types].map(([type, to]) => ({ type, may_connect_to: [...to] }));
}
