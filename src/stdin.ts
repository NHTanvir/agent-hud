/** The JSON Claude Code sends a statusline command on stdin. Every field may be missing. */
export interface StatusInput {
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  model?: { id?: string; display_name?: string };
  workspace?: { current_dir?: string; project_dir?: string };
  cost?: { total_cost_usd?: number };
  context_window?: {
    used_percentage?: number | null;
    context_window_size?: number;
    total_input_tokens?: number;
    current_usage?: {
      input_tokens?: number;
      cache_creation_input_tokens?: number;
      cache_read_input_tokens?: number;
    } | null;
  };
  rate_limits?: {
    five_hour?: { used_percentage?: number; resets_at?: number | string };
    seven_day?: { used_percentage?: number; resets_at?: number | string };
  };
  agent?: { name?: string };
}

export class InputError extends Error {}

export function parseStatus(text: string): StatusInput {
  if (!text.trim()) throw new InputError("no statusline JSON on stdin");
  try {
    const v = JSON.parse(text);
    if (typeof v !== "object" || v === null) throw new Error("not an object");
    return v as StatusInput;
  } catch (error) {
    throw new InputError(`statusline input is not valid JSON (${(error as Error).message})`);
  }
}

export function contextOf(s: StatusInput): { percent: number; used: number; size: number } | null {
  const w = s.context_window;
  if (!w) return null;
  const u = w.current_usage;
  const used =
    w.total_input_tokens ??
    (u ? (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) : 0);
  const size = w.context_window_size ?? 0;
  const percent =
    typeof w.used_percentage === "number" ? w.used_percentage : size > 0 ? (used * 100) / size : 0;
  return size > 0 || used > 0 ? { percent, used, size } : null;
}
