import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Config {
  layout: "full" | "compact";
  lines: number;
  barWidth: number;
  warnAt: number;
  dangerAt: number;
  color: "auto" | "always" | "never";
  showCost: boolean;
  showRateLimits: boolean;
  gitDirty: boolean;
  maxWidth: number;
  watchIntervalMs: number;
  agent: "auto" | "claude" | "codex";
}

export const DEFAULTS: Config = {
  layout: "full",
  lines: 5,
  barWidth: 10,
  warnAt: 70,
  dangerAt: 90,
  color: "auto",
  showCost: true,
  showRateLimits: true,
  gitDirty: false,
  maxWidth: 0,
  watchIntervalMs: 500,
  agent: "auto",
};

export class ConfigError extends Error {}

export const configDir = (): string =>
  process.env.AGENT_HUD_CONFIG ??
  join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "agent-hud");
export const cacheDir = (): string =>
  process.env.AGENT_HUD_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "agent-hud");

const CHECKS: { [K in keyof Config]: (v: unknown) => boolean } = {
  layout: (v) => v === "full" || v === "compact",
  lines: (v) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 8,
  barWidth: (v) => Number.isInteger(v) && (v as number) >= 3 && (v as number) <= 40,
  warnAt: (v) => typeof v === "number" && v > 0 && v < 100,
  dangerAt: (v) => typeof v === "number" && v > 0 && v <= 100,
  color: (v) => v === "auto" || v === "always" || v === "never",
  showCost: (v) => typeof v === "boolean",
  showRateLimits: (v) => typeof v === "boolean",
  gitDirty: (v) => typeof v === "boolean",
  maxWidth: (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 400,
  watchIntervalMs: (v) => Number.isInteger(v) && (v as number) >= 100 && (v as number) <= 10_000,
  agent: (v) => v === "auto" || v === "claude" || v === "codex",
};

export function loadConfig(file = join(configDir(), "config.json")): Config {
  if (!existsSync(file)) return { ...DEFAULTS };
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch (error) {
    throw new ConfigError(`${file} is not valid JSON (${(error as Error).message})`);
  }
  const out: Record<string, unknown> = { ...DEFAULTS };
  for (const [k, v] of Object.entries(raw)) {
    if (!(k in CHECKS))
      throw new ConfigError(`${file}: unknown key "${k}" (keys: ${Object.keys(CHECKS).join(", ")})`);
    if (!CHECKS[k as keyof Config](v))
      throw new ConfigError(`${file}: "${k}" has an invalid value ${JSON.stringify(v)}`);
    out[k] = v;
  }
  return out as unknown as Config;
}
