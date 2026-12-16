import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { incremental } from "./state.ts";

export interface CodexState {
  cwd: string;
  model: string;
  used: number;
  window: number;
  pending: Record<string, { name: string; label: string }>;
  done: Record<string, number>;
  plan: { step: string; status: string }[];
}

export const initCodex = (): CodexState => ({
  cwd: "",
  model: "",
  used: 0,
  window: 0,
  pending: {},
  done: {},
  plan: [],
});

type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

function commandLabel(args: string): string {
  try {
    const a = JSON.parse(args) as Obj;
    const c = a.command ?? a.cmd;
    return (Array.isArray(c) ? c.join(" ") : String(c ?? "")).replace(/^bash -lc /, "").slice(0, 28);
  } catch {
    return "";
  }
}

export function stepCodex(s: CodexState, row: Obj): void {
  const p = o(row.payload);
  if (row.type === "session_meta") s.cwd = String(p.cwd ?? s.cwd);
  else if (row.type === "turn_context" && typeof p.model === "string") s.model = p.model;
  else if (row.type === "event_msg" && p.type === "token_count") {
    const info = o(p.info);
    const last = o(info.last_token_usage);
    const total = o(info.total_token_usage);
    const used = Number(last.total_tokens ?? total.total_tokens ?? 0);
    if (used > 0) s.used = used;
    if (Number(info.model_context_window) > 0) s.window = Number(info.model_context_window);
  } else if (row.type === "response_item" && p.type === "function_call" && typeof p.call_id === "string") {
    const name = String(p.name);
    if (name === "update_plan") {
      try {
        const a = JSON.parse(String(p.arguments)) as { plan?: { step?: string; status?: string }[] };
        if (Array.isArray(a.plan))
          s.plan = a.plan.map((x) => ({ step: String(x.step ?? ""), status: String(x.status ?? "pending") }));
      } catch {
        // an unreadable plan update is ignored
      }
    } else
      s.pending[p.call_id] = {
        name: name === "shell" || name === "exec_command" ? "Bash" : name,
        label: commandLabel(String(p.arguments ?? "")),
      };
  } else if (
    row.type === "response_item" &&
    (p.type === "function_call_output" || p.type === "custom_tool_call_output") &&
    typeof p.call_id === "string"
  ) {
    const pending = s.pending[p.call_id];
    if (pending) {
      s.done[pending.name] = (s.done[pending.name] ?? 0) + 1;
      delete s.pending[p.call_id];
    }
  }
}

export const codexDir = (): string => join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "sessions");

function files(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/^rollout-.*\.jsonl$/.test(n)) out.push(p);
  }
  return out;
}

function firstCwd(file: string): string {
  const buf = Buffer.alloc(8192);
  const fd = openSync(file, "r");
  try {
    const n = readSync(fd, buf, 0, 8192, 0);
    const line = buf.toString("utf8", 0, n).split("\n")[0] ?? "";
    return String(o(o(JSON.parse(line)).payload).cwd ?? "");
  } catch {
    return "";
  } finally {
    closeSync(fd);
  }
}

/** The newest rollout whose first line says it ran in `cwd`. */
export function newestRollout(cwd: string, dir = codexDir()): string | null {
  const all = files(dir)
    .map((f) => ({ f, m: statSync(f).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  for (const { f } of all.slice(0, 40)) if (firstCwd(f) === cwd) return f;
  return null;
}

export function readCodex(file: string): CodexState {
  return incremental(file, initCodex, stepCodex).state;
}
