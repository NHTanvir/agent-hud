# agent-hud: a statusline HUD for Claude Code, with a watch pane for Codex CLI

```
npx agent-hud install        # shows a diff of ~/.claude/settings.json, asks, keeps a backup
agent-hud watch              # Codex CLI: a pane that follows the newest rollout for this folder
agent-hud toggle             # hide or show the HUD for this session without touching settings
```

```
[opus-5] my-project git:(main) · claude
ctx ████░░░░░░ 41% (82k/200k) · $1.24 · limit 25% (resets 1h30m)
◐ Edit auth.ts · ✓ Read ×3 · ✓ Grep ×2
◐ explore [haiku] 2m15s └─ ◐ test-runner 40s
▸ Fix auth bug (2/5)
```

- **Two agents, one layout.** Claude Code feeds the statusline JSON on stdin (model, folder, context window, cost, rate limits) and `agent-hud` reads the transcript for running tools, subagents and todos. Codex has no statusline, so `watch` tails `~/.codex/sessions/**/rollout-*.jsonl` (context from `token_count`, running calls from unanswered `function_call`s, the plan from `update_plan`).
- **Small and quiet.** Zero dependencies and 12 config keys (`layout`, `lines`, `barWidth`, `warnAt`, `dangerAt`, `color`, `showCost`, `showRateLimits`, `gitDirty`, `maxWidth`, `watchIntervalMs`, `agent` in `~/.config/agent-hud/config.json`). The branch is read from `.git/HEAD` (worktrees followed) with no process spawned; `git status` runs only with `gitDirty: true`. Transcripts are parsed incrementally, so each refresh reads only the new bytes and a half-written last line is retried.
- **Windows-safe install.** `install` writes `node "C:/path/agent-hud.mjs"` (forward slashes, quoted, no `cmd /c`), so Git Bash does not mangle it.
- **No `Intl.Segmenter`.** Truncation uses a built-in width table (wide CJK and emoji count 2).
- **Never blank.** Statusline mode always exits 0; on a problem it prints one line, `agent-hud: <reason>`.
- It makes no network calls and does not estimate cost: it shows only what the agent passes or writes locally.

Nested subagents use `parentAgentId` from `subagents/*.meta.json` when present, else they are listed side by side (`spawnDepth` is present but not enough to know the parent). Claude Code runs subagents with the `Agent` tool; older logs used `Task`; both are recognised.

## Limits

- Subagent trees depend on `parentAgentId`, which the meta files on the machine this was built on do not contain, so nested drawing is untested against real data.
- Todos come from `TodoWrite` (and best-effort `TaskCreate`/`TaskUpdate`); newer Claude Code task tools may differ.
- The Codex pane follows the rollout format as documented; the local Codex logs were too old to include `token_count` events.
- Linux only so far; Windows and macOS untested.

MIT licensed.
