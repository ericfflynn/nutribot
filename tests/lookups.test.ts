import assert from "node:assert/strict";
import { test } from "node:test";
import { historyFrom, type ChatMessage } from "@/lib/chat";
import { LOOKUP_MAX_CHARS, capResult, describeLookups, isLookup, toolName, type Lookup } from "@/lib/lookups";

const sleep: Lookup = { tool: "get_health", input: { date: "2026-11-11" }, result: '{"sleep":"5h 40m"}' };

test("lookups: only get_ and list_ tools, named without the server", () => {
  assert.equal(toolName("mcp__nutribot__get_health"), "get_health");
  assert.equal(toolName("mcp__nutribot_call__submit_call"), "submit_call");
  assert.ok(isLookup("get_health") && isLookup("list_meals"));
  assert.ok(!isLookup("draft_meal") && !isLookup("remember") && !isLookup("submit_call"));
});

test("lookups: long results are cut", () => {
  assert.equal(capResult("short"), "short");
  const cut = capResult("x".repeat(LOOKUP_MAX_CHARS + 10));
  assert.ok(cut.endsWith("… (cut)") && cut.length < LOOKUP_MAX_CHARS + 10);
});

test("lookups: full shows results, brief only the calls", () => {
  assert.match(describeLookups([sleep], true), /get_health\(\{"date":"2026-11-11"\}\) →\n\{"sleep":"5h 40m"\}/);
  assert.equal(describeLookups([sleep], false), '(You looked up: get_health({"date":"2026-11-11"}))');
  assert.equal(describeLookups([], true), "");
});

test("history: the last 3 replies carry their lookups in full", () => {
  const messages: ChatMessage[] = [];
  for (let i = 0; i < 5; i++) {
    messages.push({ id: `u${i}`, role: "user", content: `q${i}`, drafts: [], createdAt: "" });
    messages.push({ id: `a${i}`, role: "assistant", content: `a${i}`, drafts: [], createdAt: "", lookups: [sleep] });
  }
  const replies = historyFrom(messages).filter((turn) => turn.role === "assistant");
  assert.deepEqual(replies.map((turn) => turn.fullLookups), [false, false, true, true, true]);
  assert.ok(historyFrom(messages).filter((turn) => turn.role === "user").every((turn) => !turn.lookups));
});
