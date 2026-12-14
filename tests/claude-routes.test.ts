import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

// Every API route that can run Claude must ship the Claude Code binary
// (next.config.ts outputFileTracingIncludes). /api/daily-call didn't, and
// every morning call made on opening the app fell back to the rules
// (Dec 5-13, 2026).
const CLAUDE_MODULES = ["body-state/call", "lib/brain", "claude-brain", "lib/nudges", "lib/reminders", "chat-summaries"];

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routes(full);
    return name === "route.ts" ? [full] : [];
  });
}

test("routes that run Claude ship its binary", () => {
  const config = readFileSync("next.config.ts", "utf8");
  for (const file of routes("app/api")) {
    const source = readFileSync(file, "utf8");
    const runsClaude = CLAUDE_MODULES.some((module) => source.includes(`${module}"`) && /import \{[^}]*\b(ensureDailyCall|runBrain|runClaude|sendDueReminders|postNudge|summarizeConversations)\b/.test(source));
    if (!runsClaude) continue;
    const route = "/" + relative("app", file).replace(/\/route\.ts$/, "");
    assert.ok(config.includes(`"${route}": ["./node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/**"]`), `${route} runs Claude but next.config.ts doesn't ship the binary for it`);
  }
});
