import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { agentTree, readClaude } from "./claude.ts";
import { newestRollout, readCodex } from "./codex.ts";
import { type Config, type ConfigError, cacheDir, loadConfig } from "./config.ts";
import { branch, dirtyCount } from "./git.ts";
import { applyInstall, diffText, planInstall, uninstall } from "./install.ts";
import { render, type View, viewClaude, viewCodex } from "./render.ts";
import { contextOf, InputError, parseStatus } from "./stdin.ts";

export interface Io {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  stdin: () => string;
  isTTY: boolean;
  script: string;
}

export const COMMANDS: [string, string][] = [
  ["(no command)", "Render the statusline from the JSON Claude Code sends on stdin"],
  ["watch", "Codex CLI pane: redraw the newest rollout for this folder every watchIntervalMs"],
  [
    "install [--yes]",
    "Set statusLine in Claude Code's settings.json (diff first, backup, dry-run without a TTY)",
  ],
  ["uninstall", "Restore settings.json from the backup"],
  [
    "toggle [--all] [SESSION]",
    "Hide or show the HUD for a session (default: the newest session in this folder)",
  ],
  ["doctor", "What inputs were found and how much was parsed (never transcript text)"],
  ["config --print", "The effective configuration"],
];

const OPTIONS = {
  yes: { type: "boolean" },
  all: { type: "boolean" },
  print: { type: "boolean" },
  once: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

export const help = (): string =>
  ["Usage: agent-hud [command]", "", ...COMMANDS.map(([u, d]) => `  ${u.padEnd(28)} ${d}`)].join("\n");

const hiddenDir = (): string => join(cacheDir(), "hidden");
const color = (cfg: Config, tty: boolean): boolean =>
  cfg.color === "always" ? true : cfg.color === "never" ? false : tty && !process.env.NO_COLOR;

export function renderStatus(
  text: string,
  cfg: Config,
  io: { cwd: string; isTTY: boolean },
  now = Date.now(),
): string[] {
  const s = parseStatus(text);
  if (s.session_id && (existsSync(join(hiddenDir(), s.session_id)) || existsSync(join(hiddenDir(), "all"))))
    return [];
  const cwd = s.workspace?.current_dir ?? s.cwd ?? io.cwd;
  const base = {
    model: s.model?.display_name ?? s.model?.id ?? "",
    cwd,
    branch: branch(cwd),
    dirty: cfg.gitDirty ? dirtyCount(cwd) : undefined,
    context: contextOf(s),
    cost: typeof s.cost?.total_cost_usd === "number" ? s.cost.total_cost_usd : undefined,
    limit:
      s.rate_limits?.five_hour?.used_percentage !== undefined
        ? { percent: s.rate_limits.five_hour.used_percentage, resets: s.rate_limits.five_hour.resets_at }
        : undefined,
  };
  const state = s.transcript_path ? readClaude(s.transcript_path) : null;
  const view: View = state
    ? viewClaude(state, { ...base, model: base.model || state.model }, agentTree(state, s.transcript_path))
    : { ...base, agent: "claude", tools: { running: [], done: [] }, agents: [], todos: null };
  return render(view, cfg, { color: color(cfg, io.isTTY), now });
}

export function renderCodex(cwd: string, cfg: Config, tty: boolean, now = Date.now()): string[] {
  const file = newestRollout(cwd);
  if (!file) return [`agent-hud: no Codex rollout found for ${cwd}`];
  const s = readCodex(file);
  const percent = s.window > 0 ? (s.used * 100) / s.window : 0;
  return render(
    viewCodex(s, {
      model: s.model,
      cwd: s.cwd || cwd,
      branch: branch(cwd),
      context: s.window ? { percent, used: s.used, size: s.window } : null,
    }),
    cfg,
    { color: color(cfg, tty), now },
  );
}

export async function main(argv: string[], io: Io): Promise<number> {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    io.err(`agent-hud: ${(error as Error).message}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (values.help) {
    io.out(help());
    return 0;
  }
  let cfg: Config;
  try {
    cfg = loadConfig();
  } catch (error) {
    if (command === undefined) {
      io.out(`agent-hud: ${(error as ConfigError).message}`);
      return 0;
    }
    io.err(`error: ${(error as Error).message}`);
    return 2;
  }

  if (command === undefined) {
    // Statusline mode never exits non-zero; a problem becomes one visible line.
    try {
      const lines =
        cfg.agent === "codex" ? renderCodex(io.cwd, cfg, io.isTTY) : renderStatus(io.stdin(), cfg, io);
      for (const l of lines) io.out(l);
    } catch (error) {
      io.out(`agent-hud: ${error instanceof InputError ? error.message : (error as Error).message}`);
    }
    return 0;
  }
  if (command === "watch") {
    const once = values.once ?? false;
    let drawn = 0;
    const draw = (): void => {
      const lines = renderCodex(io.cwd, cfg, io.isTTY);
      if (drawn) process.stdout.write(`\u001b[${drawn}A`);
      for (const l of lines) process.stdout.write(`\u001b[2K${l}\n`);
      for (let i = lines.length; i < drawn; i++) process.stdout.write("\u001b[2K\n");
      drawn = Math.max(drawn, lines.length);
    };
    draw();
    if (once) return 0;
    await new Promise<void>((resolve) => {
      const t = setInterval(draw, cfg.watchIntervalMs);
      process.once("SIGINT", () => {
        clearInterval(t);
        resolve();
      });
    });
    return 0;
  }
  if (command === "config") {
    io.out(JSON.stringify(cfg, null, 2));
    return 0;
  }
  if (command === "install") {
    let p: ReturnType<typeof planInstall>;
    try {
      p = planInstall(io.script);
    } catch (error) {
      io.err(`error: ${(error as Error).message}`);
      return 1;
    }
    io.out(diffText(p.before, p.after));
    if (p.replaces) io.out(`\nThis replaces your existing statusLine: ${JSON.stringify(p.replaces)}`);
    if (!io.isTTY && !values.yes) {
      io.out("\nDry run (no terminal to ask in). Run with --yes to apply.");
      return 0;
    }
    if (!values.yes) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question("\nWrite this? [y/N] ");
      rl.close();
      if (!/^y(es)?$/i.test(answer.trim())) {
        io.out("Nothing written.");
        return 0;
      }
    }
    io.out(applyInstall(p));
    return 0;
  }
  if (command === "uninstall") {
    io.out(uninstall());
    return 0;
  }
  if (command === "toggle") {
    mkdirSync(hiddenDir(), { recursive: true });
    const id = values.all ? "all" : (rest[0] ?? newestSession(io.cwd));
    if (!id) {
      io.err("error: no session found for this folder; pass a session id or --all");
      return 1;
    }
    const flag = join(hiddenDir(), id);
    if (existsSync(flag)) {
      rmSync(flag);
      io.out(`HUD shown for ${id}`);
    } else {
      writeFileSync(flag, "");
      io.out(`HUD hidden for ${id}`);
    }
    return 0;
  }
  if (command === "doctor") {
    io.out(`config: ${JSON.stringify(cfg)}`);
    const projects = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
    io.out(
      `claude projects folder: ${existsSync(projects) ? `${readdirSync(projects).length} projects` : "not found"}`,
    );
    const id = newestSession(io.cwd);
    io.out(`newest session for this folder: ${id ?? "none"}`);
    const rollout = newestRollout(io.cwd);
    io.out(`codex rollout for this folder: ${rollout ? "found" : "none"}`);
    if (rollout)
      io.out(
        `  parsed: model ${readCodex(rollout).model || "?"}, ${Object.keys(readCodex(rollout).pending).length} pending calls`,
      );
    return 0;
  }
  io.err(`error: unknown command "${command}". Run agent-hud --help`);
  return 2;
}

/** The newest Claude session file for the project folder of `cwd`. */
export function newestSession(cwd: string): string | null {
  const dir = join(
    process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"),
    "projects",
    cwd.replace(/[^A-Za-z0-9]/g, "-"),
  );
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((n) => n.endsWith(".jsonl"))
    .map((n) => ({ n, m: statSync(join(dir, n)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  return files[0] ? files[0].n.replace(/\.jsonl$/, "") : null;
}
