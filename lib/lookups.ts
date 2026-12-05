// What the chat looked up for a reply (docs/chat-redesign-plan.md, Phase 3):
// each get_ or list_ tool call and its result, saved on the reply's
// chat_messages row (lookups) and shown to the next few turns, so a follow-up
// ("why?") builds on what was read instead of on the reply's summary.
// Drafting tools aren't kept: drafts are stored and passed back on their own.

export type Lookup = { tool: string; input: Record<string, unknown>; result: string };

// The most of one result kept; a long list is cut, not dropped.
export const LOOKUP_MAX_CHARS = 6000;
// Replies whose lookups the next turn sees in full; earlier ones get a line.
export const FULL_LOOKUP_REPLIES = 3;

export function isLookup(tool: string) {
  return /^(get|list)_/.test(tool);
}

// "mcp__nutribot__get_health" → "get_health".
export function toolName(qualified: string) {
  return qualified.split("__").at(-1) ?? qualified;
}

export function capResult(result: string) {
  return result.length > LOOKUP_MAX_CHARS ? `${result.slice(0, LOOKUP_MAX_CHARS)}… (cut)` : result;
}

function call(lookup: Lookup) {
  return `${lookup.tool}(${JSON.stringify(lookup.input)})`;
}

// The lines a reply's lookups add to the history: each call with its result,
// or, for older replies, the calls alone.
export function describeLookups(lookups: readonly Lookup[], full: boolean) {
  if (!lookups.length) return "";
  if (!full) return `(You looked up: ${lookups.map(call).join(", ")})`;
  return `(You looked up:\n${lookups.map((lookup) => `${call(lookup)} →\n${lookup.result}`).join("\n")}\n)`;
}
