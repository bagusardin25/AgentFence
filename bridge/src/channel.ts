// One long-lived child process speaking the AgentFence line protocol
// (bridge/PROTOCOL.md): one request line in, one JSON line out, strictly in order.
// For the QNX target the child is `ssh root@vm "on -T <type> <program> --stdio"`, so
// the remote process keeps its pid (and therefore its taint state) across requests.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";

export interface Reply {
  ok: boolean;
  status?: number;
  error?: string;
  kind?: string;
  [key: string]: unknown;
}

export class ChannelError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface Waiter {
  resolve: (r: Reply) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  /** The process this request was written to; only it may answer or fail it. */
  child: ChildProcessWithoutNullStreams;
}

export class LineChannel {
  readonly name: string;
  private readonly argv: string[];
  private readonly cwd: string;
  private readonly timeoutMs: number;
  private child: ChildProcessWithoutNullStreams | null = null;
  private waiter: Waiter | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly stderrTail: string[] = [];
  starts = 0;

  constructor(name: string, argv: string[], cwd: string, timeoutMs: number) {
    this.name = name;
    this.argv = argv;
    this.cwd = cwd;
    this.timeoutMs = timeoutMs;
  }

  get alive(): boolean {
    return this.child !== null && this.child.exitCode === null && this.child.signalCode === null;
  }

  stderr(): string {
    return this.stderrTail.join("\n");
  }

  private start(): ChildProcessWithoutNullStreams {
    const child = spawn(this.argv[0], this.argv.slice(1), {
      cwd: this.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.starts += 1;
    // Lines from a process we already gave up on (timed out, replaced) are dropped, so a
    // late reply can never answer the next request (BUGS #35).
    createInterface({ input: child.stdout }).on("line", (line) => this.onLine(child, line));
    createInterface({ input: child.stderr }).on("line", (line) => {
      this.stderrTail.push(line);
      if (this.stderrTail.length > 50) this.stderrTail.shift();
    });
    child.stdin.on("error", () => undefined); // EPIPE when the child died; reported via exit
    child.on("error", (err) => this.onDown(child, new ChannelError(503, `${this.name} failed to start: ${err.message}`)));
    child.on("exit", (code, signal) =>
      this.onDown(child, new ChannelError(503, `${this.name} exited (${code ?? signal})${this.lastStderr()}`)));
    this.child = child;
    return child;
  }

  private lastStderr(): string {
    const last = this.stderrTail.at(-1);
    return last ? `: ${last}` : "";
  }

  private onDown(child: ChildProcessWithoutNullStreams, err: Error): void {
    if (this.child === child) this.child = null;
    this.settle(child, null, err);
  }

  private onLine(child: ChildProcessWithoutNullStreams, line: string): void {
    if (!line.trim()) return;
    let parsed: Reply;
    try {
      parsed = JSON.parse(line) as Reply;
    } catch {
      this.settle(child, null, new ChannelError(502, `${this.name} sent a non-JSON line: ${line.slice(0, 120)}`));
      return;
    }
    this.settle(child, parsed, null);
  }

  private settle(from: ChildProcessWithoutNullStreams, reply: Reply | null, err: Error | null): void {
    const w = this.waiter;
    if (!w || w.child !== from) return;
    this.waiter = null;
    clearTimeout(w.timer);
    if (err) w.reject(err);
    else w.resolve(reply!);
  }

  /** Send one request line; resolves with the parsed JSON reply (ok or not). */
  request(line: string, timeoutMs = this.timeoutMs): Promise<Reply> {
    if (/[\r\n]/.test(line)) return Promise.reject(new ChannelError(400, "request contains a newline"));
    const run = () =>
      new Promise<Reply>((resolve, reject) => {
        const child = this.alive ? this.child! : this.start();
        const timer = setTimeout(() => {
          this.waiter = null;
          reject(new ChannelError(504, `${this.name}: no reply within ${timeoutMs} ms`));
          // The reply order is lost: forget this process now (not when it exits), so the
          // next request starts a fresh one instead of failing on this one's exit.
          if (this.child === child) this.child = null;
          child.kill();
        }, timeoutMs);
        this.waiter = { resolve, reject, timer, child };
        child.stdin.write(line + "\n");
      });
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  async close(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.child = null;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        child.kill();
        resolve();
      }, 1000);
      child.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
      child.stdin.end("quit\n");
    });
  }
}
