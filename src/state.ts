import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cacheDir } from "./config.ts";

interface Saved<S> {
  offset: number;
  size: number;
  mtimeMs: number;
  state: S;
}

export interface Parsed<S> {
  state: S;
  bytesRead: number;
}

/**
 * Parse a JSONL file incrementally: only bytes after the last complete line are read, and a half-written final
 * line is left for next time. If the file shrank, parsing starts over.
 */
export function incremental<S>(
  file: string,
  init: () => S,
  step: (state: S, row: Record<string, unknown>) => void,
  dir = join(cacheDir(), "state"),
): Parsed<S> {
  const key = join(dir, `${createHash("sha1").update(file).digest("hex").slice(0, 16)}.json`);
  let saved: Saved<S> | null = null;
  try {
    saved = JSON.parse(readFileSync(key, "utf8")) as Saved<S>;
  } catch {
    saved = null;
  }
  const st = statSync(file);
  if (!saved || st.size < saved.offset) saved = { offset: 0, size: 0, mtimeMs: 0, state: init() };
  if (st.size === saved.offset) return { state: saved.state, bytesRead: 0 };
  const len = st.size - saved.offset;
  const buf = Buffer.alloc(len);
  const fd = openSync(file, "r");
  try {
    readSync(fd, buf, 0, len, saved.offset);
  } finally {
    closeSync(fd);
  }
  const text = buf.toString("utf8");
  const end = text.lastIndexOf("\n");
  if (end === -1) return { state: saved.state, bytesRead: len };
  for (const line of text.slice(0, end).split("\n")) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as Record<string, unknown>;
      if (row && typeof row === "object") step(saved.state, row);
    } catch {
      // a corrupt line is skipped; the rest of the file is still good
    }
  }
  const next: Saved<S> = {
    offset: saved.offset + Buffer.byteLength(text.slice(0, end + 1)),
    size: st.size,
    mtimeMs: st.mtimeMs,
    state: saved.state,
  };
  try {
    mkdirSync(dir, { recursive: true });
    const tmp = `${key}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(next));
    renameSync(tmp, key);
  } catch {
    // the cache is an optimisation only
  }
  return { state: next.state, bytesRead: len };
}

export const exists = existsSync;
