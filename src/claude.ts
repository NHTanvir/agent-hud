import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { incremental } from "./state.ts";

export interface Todo {
  content: string;
  status: string;
}

export interface Pending {
  name: string;
  label: string;
  start: string;
}

export interface ClaudeState {
  model: string;
  pending: Record<string, Pending>;
  done: Record<string, number>;
  agents: Record<string, { description: string; type: string; start: string }>;
  todos: Todo[];
}

export const initClaude = (): ClaudeState => ({ model: "", pending: {}, done: {}, agents: {}, todos: [] });

type Obj = Record<string, unknown>;
const label = (name: string, input: Obj): string => {
  const f = input.file_path ?? input.path ?? input.notebook_path;
  if (typeof f === "string") return basename(f);
  const c = input.command ?? input.pattern ?? input.query ?? input.url ?? input.description;
  return typeof c === "string" ? c.replace(/\s+/g, " ").slice(0, 28) : name;
};

const SUBAGENT_TOOLS = new Set(["Task", "Agent"]);

export function stepClaude(s: ClaudeState, row: Obj): void {
  const message = (row.message ?? {}) as Obj;
  const content = Array.isArray(message.content) ? (message.content as Obj[]) : [];
  if (row.type === "assistant") {
    if (typeof message.model === "string" && message.model !== "<synthetic>") s.model = message.model;
    for (const b of content) {
      if (b.type !== "tool_use" || typeof b.id !== "string") continue;
      const name = String(b.name);
      const input = (b.input ?? {}) as Obj;
      if (SUBAGENT_TOOLS.has(name))
        s.agents[b.id] = {
          description: String(input.description ?? input.subagent_type ?? "agent"),
          type: String(input.subagent_type ?? "agent"),
          start: String(row.timestamp ?? ""),
        };
      else s.pending[b.id] = { name, label: label(name, input), start: String(row.timestamp ?? "") };
      if (name === "TodoWrite" && Array.isArray(input.todos))
        s.todos = (input.todos as Obj[]).map((t) => ({
          content: String(t.content ?? t.subject ?? ""),
          status: String(t.status ?? "pending"),
        }));
      if (name === "TaskCreate")
        s.todos.push({ content: String(input.subject ?? input.description ?? ""), status: "pending" });
      if (name === "TaskUpdate" && typeof input.taskId !== "undefined") {
        const i = Number(input.taskId) - 1;
        if (s.todos[i] && typeof input.status === "string") (s.todos[i] as Todo).status = input.status;
      }
    }
  } else if (row.type === "user") {
    for (const b of content) {
      if (b.type !== "tool_result" || typeof b.tool_use_id !== "string") continue;
      const id = b.tool_use_id;
      if (s.pending[id]) {
        const name = (s.pending[id] as Pending).name;
        s.done[name] = (s.done[name] ?? 0) + 1;
        delete s.pending[id];
      }
      delete s.agents[id];
    }
  }
}

export interface AgentNode {
  id: string;
  description: string;
  type: string;
  start: string;
  children: AgentNode[];
}

/** Running subagents as a tree: parentAgentId from subagents/*.meta.json when present, else spawnDepth under the previous agent. */
export function agentTree(state: ClaudeState, transcript: string | undefined): AgentNode[] {
  const nodes = new Map<string, AgentNode>();
  const meta = new Map<string, { parentAgentId?: string; spawnDepth?: number }>();
  if (transcript) {
    const dir = join(dirname(transcript), basename(transcript, ".jsonl"), "subagents");
    if (existsSync(dir)) {
      for (const f of readdirSync(dir).filter((n) => n.endsWith(".meta.json"))) {
        try {
          const m = JSON.parse(readFileSync(join(dir, f), "utf8")) as Obj;
          if (typeof m.toolUseId === "string")
            meta.set(m.toolUseId, {
              parentAgentId: typeof m.parentAgentId === "string" ? m.parentAgentId : undefined,
              spawnDepth: typeof m.spawnDepth === "number" ? m.spawnDepth : undefined,
            });
        } catch {
          // skip unreadable meta files
        }
      }
    }
  }
  for (const [id, a] of Object.entries(state.agents))
    nodes.set(id, { id, description: a.description, type: a.type, start: a.start, children: [] });
  const roots: AgentNode[] = [];
  for (const node of nodes.values()) {
    const parent = meta.get(node.id)?.parentAgentId;
    const p = parent ? nodes.get(parent) : undefined;
    if (p) p.children.push(node);
    else roots.push(node);
  }
  return roots;
}

export function readClaude(transcript: string): ClaudeState | null {
  if (!existsSync(transcript)) return null;
  return incremental(transcript, initClaude, stepClaude).state;
}
