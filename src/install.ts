import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const settingsPath = (): string =>
  join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "settings.json");
export const backupPath = (): string => `${settingsPath()}.agent-hud.bak`;

/** `node "C:/path/agent-hud.mjs"`: forward slashes and double quotes, no `cmd /c`, so Git Bash and cmd.exe both run it. */
export function statusCommand(script: string): string {
  return `node "${script.replace(/\\/g, "/")}"`;
}

export function diffText(before: string | null, after: string): string {
  const a = before === null ? [] : before.replace(/\n$/, "").split("\n");
  const b = after.replace(/\n$/, "").split("\n");
  const out = ["--- settings.json", "+++ settings.json"];
  const setA = new Set(a);
  const setB = new Set(b);
  for (const l of a) if (!setB.has(l)) out.push(`-${l}`);
  for (const l of b) out.push(setA.has(l) ? ` ${l}` : `+${l}`);
  return out.join("\n");
}

export interface InstallPlan {
  file: string;
  before: string | null;
  after: string;
  replaces: unknown;
}

export function planInstall(script: string): InstallPlan {
  const file = settingsPath();
  const before = existsSync(file) ? readFileSync(file, "utf8") : null;
  let data: Record<string, unknown> = {};
  if (before?.trim()) {
    try {
      data = JSON.parse(before) as Record<string, unknown>;
    } catch (error) {
      throw new Error(`${file} is not plain JSON (${(error as Error).message}); not touching it`);
    }
  }
  const replaces = data.statusLine;
  data.statusLine = { type: "command", command: statusCommand(script) };
  return { file, before, after: `${JSON.stringify(data, null, 2)}\n`, replaces };
}

export function applyInstall(p: InstallPlan): string {
  mkdirSync(dirname(p.file), { recursive: true });
  if (p.before !== null && !existsSync(backupPath())) copyFileSync(p.file, backupPath());
  writeFileSync(p.file, p.after);
  return p.before !== null ? `wrote ${p.file} (backup: ${backupPath()})` : `wrote ${p.file}`;
}

export function uninstall(): string {
  if (!existsSync(backupPath())) {
    if (!existsSync(settingsPath())) return "nothing to uninstall";
    const data = JSON.parse(readFileSync(settingsPath(), "utf8")) as Record<string, unknown>;
    if (!data.statusLine) return "no statusLine is set";
    delete data.statusLine;
    writeFileSync(settingsPath(), `${JSON.stringify(data, null, 2)}\n`);
    return `removed statusLine from ${settingsPath()} (there was no backup to restore)`;
  }
  copyFileSync(backupPath(), settingsPath());
  rmSync(backupPath());
  return `restored ${settingsPath()} from the backup`;
}
