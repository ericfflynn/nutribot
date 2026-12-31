import { mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { query, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { joinTurnTexts } from "./chat-text";
import { capResult, isLookup, toolName, type Lookup } from "./lookups";

// Runs one request through the Claude Code binary (Agent SDK), authenticated by
// CLAUDE_CODE_OAUTH_TOKEN. No built-in tools, no settings from disk and no
// saved sessions: Claude sees our system prompt, our tools and the prompt.

const DEFAULT_MODEL = "claude-sonnet-5-5";

// Claude Code writes config and caches under CLAUDE_CONFIG_DIR. Keep it in /tmp:
// it's the only writable path on Vercel, and locally it keeps the owner's own
// ~/.claude (memory, plugins, MCP servers) out of the app's requests.
const configDir = join(tmpdir(), "nutribot-claude");

export type ClaudeRun = {
  text: string;
  model: string;
  durationMs: number;
  turns: number;
  // The get_ and list_ calls made and what they returned (lib/lookups.ts).
  lookups: Lookup[];
};

export class BrainError extends Error {}

export async function runClaude({
  system,
  prompt,
  server,
  effort = "low",
  maxTurns = 8,
  recheck
}: {
  system: string;
  prompt: string;
  // In-process MCP server holding our tools; every tool on it is pre-approved.
  server?: { name: string; config: McpSdkServerConfigWithInstance; tools: string[] };
  effort?: "low" | "medium" | "high";
  maxTurns?: number;
  // Reads the finished reply; a string sends it back, once, to be written
  // again with that note, and the first version is dropped.
  recheck?: (reply: string) => string | null;
}): Promise<ClaudeRun> {
  if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) {
    throw new BrainError("CLAUDE_CODE_OAUTH_TOKEN is not set.");
  }
  mkdirSync(configDir, { recursive: true });

  // An API key outranks the OAuth token, which would silently bill per token.
  const { ANTHROPIC_API_KEY: _apiKey, ...env } = process.env;
  const model = process.env.CLAUDE_MODEL || DEFAULT_MODEL;
  const started = Date.now();

  const said = new Map<string, string[]>(); // text per assistant message
  // The turns written before a recheck: not part of the reply.
  const dropped = new Set<string>();
  let rechecked = false;
  let firstVersion: string | null = null;

  const run = query({
    prompt,
    options: {
      model,
      effort,
      systemPrompt: system,
      tools: [],
      settingSources: [],
      persistSession: false,
      maxTurns,
      cwd: tmpdir(),
      // NO_PREFIX: Claude sees our tools under their own names ("get_rules"), as
      // the prompts and history write them. With the default names
      // ("mcp__nutribot__get_rules") it sometimes called the short one, got "No
      // such tool available" and had to call again. Approvals below still go by
      // the long name.
      env: { ...env, CLAUDE_CONFIG_DIR: configDir, CLAUDE_AGENT_SDK_MCP_NO_PREFIX: "1" } as Record<string, string>,
      mcpServers: server ? { [server.name]: server.config } : {},
      allowedTools: server ? server.tools.map((tool) => `mcp__${server.name}__${tool}`) : [],
      // Anything not pre-approved above is denied rather than prompted for.
      permissionMode: "dontAsk",
      hooks: recheck
        ? {
            Stop: [
              {
                hooks: [
                  async (input) => {
                    if (rechecked || input.hook_event_name !== "Stop") return {};
                    // The hook can run before the loop below has read the last turn.
                    const reply = [...[...said.values()].map((turn) => turn.join("\n\n")), input.last_assistant_message ?? ""].join("\n\n");
                    const note = recheck(reply);
                    if (!note) return {};
                    rechecked = true;
                    const last = input.last_assistant_message?.trim() ?? "";
                    // Already read: nothing left to catch, and a second
                    // version may rightly say the same.
                    firstVersion = [...said.values()].some((turn) => turn.join("\n\n").trim() === last) ? null : last;
                    for (const id of said.keys()) dropped.add(id);
                    return { decision: "block", reason: note };
                  }
                ]
              }
            ]
          }
        : undefined
    }
  });

  // The result message only carries the last turn's text. Claude often talks,
  // calls a tool, then adds a closing line ("Rest up tonight."), so keep the
  // text from every turn or the reply loses everything said before the tool.
  // A turn that restates an earlier one replaces it (joinTurnTexts).
  const calls = new Map<string, Omit<Lookup, "result">>(); // lookups awaiting their result, by tool_use id
  const lookups: Lookup[] = [];
  for await (const message of run) {
    if (message.type === "user" && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        if (block.type !== "tool_result") continue;
        const pending = calls.get(block.tool_use_id);
        if (!pending) continue;
        const result =
          typeof block.content === "string"
            ? block.content
            : (block.content ?? []).map((part) => (part.type === "text" ? part.text : "")).join("\n");
        lookups.push({ ...pending, result: capResult(result) });
        calls.delete(block.tool_use_id);
      }
      continue;
    }
    if (message.type === "assistant") {
      const turn = said.get(message.message.id) ?? [];
      for (const block of message.message.content) {
        if (block.type === "text" && block.text.trim()) turn.push(block.text.trim());
        if (block.type === "tool_use" && isLookup(toolName(block.name))) {
          calls.set(block.id, { tool: toolName(block.name), input: (block.input ?? {}) as Record<string, unknown> });
        }
      }
      // The last turn before a recheck may only arrive here after it.
      if (firstVersion && turn.join("\n\n").trim() === firstVersion && !dropped.has(message.message.id)) {
        dropped.add(message.message.id);
        firstVersion = null;
      }
      said.set(message.message.id, turn);
      continue;
    }
    if (message.type !== "result") continue;
    if (message.subtype !== "success") {
      throw new BrainError(`Claude run failed: ${message.subtype}`);
    }
    const joined = joinTurnTexts([...said].filter(([id]) => !dropped.has(id)).map(([, turn]) => turn.join("\n\n")));
    const text = joined || message.result;
    return { text, model, durationMs: Date.now() - started, turns: message.num_turns, lookups };
  }
  throw new BrainError("Claude run ended without a result.");
}
