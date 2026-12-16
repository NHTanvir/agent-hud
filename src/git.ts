import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** The git dir for a folder, following a worktree's `.git` file (`gitdir: ...`). Reads files only. */
function gitDir(start: string): string | null {
  let dir = resolve(start);
  for (;;) {
    const dot = join(dir, ".git");
    if (existsSync(dot)) {
      if (statSync(dot).isDirectory()) return dot;
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, "utf8"));
      if (m)
        return isAbsolute(m[1] as string) ? (m[1] as string).trim() : resolve(dir, (m[1] as string).trim());
      return null;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** The branch name from `.git/HEAD`, or a short commit id when detached. No process is spawned. */
export function branch(cwd: string): string | null {
  const dir = gitDir(cwd);
  if (!dir) return null;
  try {
    const head = readFileSync(join(dir, "HEAD"), "utf8").trim();
    const m = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    return m ? (m[1] as string) : head.slice(0, 7);
  } catch {
    return null;
  }
}

/** Number of changed paths. This is the only place a process is started, and only when `gitDirty` is on. */
export function dirtyCount(cwd: string): number | null {
  try {
    return execFileSync("git", ["status", "--porcelain"], {
      cwd,
      encoding: "utf8",
      timeout: 1500,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\n")
      .filter(Boolean).length;
  } catch {
    return null;
  }
}
