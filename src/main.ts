import { readFileSync } from "node:fs";
import { main } from "./cli.ts";

try {
  process.exitCode = await main(process.argv.slice(2), {
    out: (t) => process.stdout.write(`${t}\n`),
    err: (t) => process.stderr.write(`${t}\n`),
    cwd: process.cwd(),
    stdin: () => {
      try {
        return readFileSync(0, "utf8");
      } catch {
        return "";
      }
    },
    isTTY: Boolean(process.stdout.isTTY),
    script: process.argv[1] ?? "agent-hud",
  });
} catch (error) {
  // A statusline command must never fail visibly with a stack trace.
  process.stdout.write(`agent-hud: ${(error as Error).message}\n`);
  process.exitCode = 0;
}
