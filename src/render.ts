import { basename } from "node:path";
import type { AgentNode, ClaudeState } from "./claude.ts";
import type { CodexState } from "./codex.ts";
import type { Config } from "./config.ts";
import { truncate } from "./width.ts";

const c = (on: boolean, code: string, s: string): string => (on ? `\u001b[${code}m${s}\u001b[0m` : s);

export const kilo = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);

export function bar(percent: number, width: number, cfg: Config, color: boolean): string {
  const p = Math.max(0, Math.min(100, percent));
  const filled = Math.round((p / 100) * width);
  const code = p >= cfg.dangerAt ? "31" : p >= cfg.warnAt ? "33" : "32";
  return `${c(color, code, "█".repeat(filled))}${c(color, "2", "░".repeat(width - filled))}`;
}

export function age(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60
    ? `${s}s`
    : s < 3600
      ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`
      : `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

export function resetsIn(at: number | string | undefined, now: number): string {
  if (at === undefined) return "";
  const t = typeof at === "number" ? (at < 1e12 ? at * 1000 : at) : Date.parse(at);
  if (Number.isNaN(t) || t <= now) return "";
  return ` (resets ${
    age(t - now)
      .replace(/(\d+)s$/, "")
      .replace(/m(\d+)$/, "m") || "soon"
  })`;
}

export interface View {
  agent: "claude" | "codex";
  model: string;
  cwd: string;
  branch: string | null;
  dirty?: number | null;
  context?: { percent: number; used: number; size: number } | null;
  cost?: number;
  limit?: { percent: number; resets?: number | string };
  tools: { running: string[]; done: [string, number][] };
  agents: AgentNode[];
  todos: { text: string; done: number; total: number } | null;
}

const short = (model: string): string =>
  model
    .replace(/^claude-/, "")
    .replace(/-\d{8}$/, "")
    .split("-")
    .slice(0, 2)
    .join("-") ||
  model ||
  "?";

export function todosLine(todos: { content: string; status: string }[]): View["todos"] {
  if (!todos.length) return null;
  const done = todos.filter((t) => t.status === "completed").length;
  const active = todos.find((t) => t.status === "in_progress") ?? todos.find((t) => t.status !== "completed");
  return { text: active?.content ?? "all done", done, total: todos.length };
}

export function viewClaude(
  s: ClaudeState,
  base: Omit<View, "tools" | "agents" | "todos" | "agent">,
  nodes: AgentNode[],
): View {
  const running = Object.values(s.pending).map((p) => `${p.name} ${p.label}`.trim());
  const done = Object.entries(s.done)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3) as [string, number][];
  return {
    ...base,
    agent: "claude",
    tools: { running: running.slice(-3), done },
    agents: nodes,
    todos: todosLine(s.todos),
  };
}

export function viewCodex(s: CodexState, base: Omit<View, "tools" | "agents" | "todos" | "agent">): View {
  const running = Object.values(s.pending).map((p) => `${p.name} ${p.label}`.trim());
  const done = Object.entries(s.done)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3) as [string, number][];
  return {
    ...base,
    agent: "codex",
    tools: { running: running.slice(-3), done },
    agents: [],
    todos: todosLine(s.plan.map((p) => ({ content: p.step, status: p.status }))),
  };
}

function agentLine(nodes: AgentNode[], now: number, color: boolean): string {
  const one = (n: AgentNode): string =>
    `${c(color, "36", "◐")} ${n.description.slice(0, 22)}${n.type && n.type !== "agent" ? ` [${n.type}]` : ""}${n.start ? ` ${age(now - Date.parse(n.start))}` : ""}${n.children.map((k) => ` └─ ${one(k)}`).join("")}`;
  return nodes.slice(0, 3).map(one).join("  ");
}

export function render(v: View, cfg: Config, opts: { color: boolean; now?: number }): string[] {
  const color = opts.color;
  const now = opts.now ?? Date.now();
  const lines: string[] = [];
  lines.push(
    `[${c(color, "36", short(v.model))}] ${c(color, "33", basename(v.cwd) || "~")}${v.branch ? ` git:(${c(color, "35", v.branch)}${v.dirty ? c(color, "31", `*${v.dirty}`) : ""})` : ""} · ${v.agent}`,
  );
  const ctx: string[] = [];
  if (v.context)
    ctx.push(
      `ctx ${bar(v.context.percent, cfg.barWidth, cfg, color)} ${Math.round(v.context.percent)}%${v.context.size ? ` (${kilo(v.context.used)}/${kilo(v.context.size)})` : ""}`,
    );
  else ctx.push("ctx n/a");
  if (cfg.showCost && v.cost !== undefined) ctx.push(`$${v.cost.toFixed(2)}`);
  if (cfg.showRateLimits && v.limit)
    ctx.push(`limit ${Math.round(v.limit.percent)}%${resetsIn(v.limit.resets, now)}`);
  lines.push(ctx.join(" · "));
  if (cfg.layout === "full") {
    const t = [
      ...v.tools.running.map((r) => `${c(color, "33", "◐")} ${r}`),
      ...v.tools.done.map(([n, k]) => `${c(color, "32", "✓")} ${n}${k > 1 ? ` ×${k}` : ""}`),
    ];
    if (t.length) lines.push(t.join(" · "));
    if (v.agents.length) lines.push(agentLine(v.agents, now, color));
    if (v.todos) lines.push(`▸ ${v.todos.text} (${v.todos.done}/${v.todos.total})`);
  }
  return lines.slice(0, cfg.lines).map((l) => (cfg.maxWidth ? truncate(l, cfg.maxWidth) : l));
}
