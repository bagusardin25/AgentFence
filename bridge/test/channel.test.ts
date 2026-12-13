// LineChannel recovers after a timeout (BUGS #35): the next request gets a fresh process
// and its own reply, not the dying process's exit or a late line.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LineChannel } from "../src/channel.ts";

// A child that never answers "slow ..." lines, answers "late ..." after 400 ms, and echoes the rest.
const CHILD = `
const rl = require("node:readline").createInterface({ input: process.stdin });
rl.on("line", (l) => {
  if (l.startsWith("slow")) return;
  const out = () => process.stdout.write(JSON.stringify({ ok: true, echo: l, pid: process.pid }) + "\\n");
  if (l.startsWith("late")) setTimeout(out, 900); else out();
});`;

describe("LineChannel", () => {
  it("answers the next request from a fresh process after a timeout", async () => {
    // Requests that start a process get a generous timeout (spawning node can take a while on
    // a busy Windows host); the ones meant to time out get a short one.
    const SPAWN = 10000;
    const SHORT = 400;
    const ch = new LineChannel("fake", [process.execPath, "-e", CHILD], process.cwd(), SPAWN);
    const first = await ch.request("fast 1", SPAWN);
    await assert.rejects(ch.request("slow 2", SHORT), (e: Error & { status?: number }) => e.status === 504);
    const third = await ch.request("fast 3", SPAWN);
    assert.equal(third.echo, "fast 3");
    assert.notEqual(third.pid, first.pid, "a new process after the timeout");
    await assert.rejects(ch.request("late 4", SHORT), (e: Error & { status?: number }) => e.status === 504);
    const fifth = await ch.request("fast 5", SPAWN);
    assert.equal(fifth.echo, "fast 5", "a late reply never answers the next request");
    await new Promise((r) => setTimeout(r, 1000));
    const sixth = await ch.request("fast 6", SPAWN);
    assert.equal(sixth.echo, "fast 6");
    await ch.close();
  });
});
