import assert from "node:assert/strict";
import { test } from "node:test";
import { joinTurnTexts, parseChatText } from "@/lib/chat-text";

test("paragraphs split on blank lines, single newlines stay in the paragraph", () => {
  assert.deepEqual(parseChatText("One.\nStill one.\n\nTwo."), [
    { kind: "p", lines: ["One.", "Still one."] },
    { kind: "p", lines: ["Two."] }
  ]);
});

test("bullet and numbered lists group their lines", () => {
  assert.deepEqual(parseChatText("Your watch:\n\n- **Resting HR:** 71\n- HRV 64 ms\n\n1. First\n2) Second\nAfter."), [
    { kind: "p", lines: ["Your watch:"] },
    { kind: "ul", items: ["**Resting HR:** 71", "HRV 64 ms"] },
    { kind: "ol", items: ["First", "Second"] },
    { kind: "p", lines: ["After."] }
  ]);
});

test("heading marks are dropped, numbers in text are not lists", () => {
  assert.deepEqual(parseChatText("## Today\n3.5 hours of sleep"), [{ kind: "p", lines: ["Today", "3.5 hours of sleep"] }]);
});

test("a later turn that restates an earlier one replaces it", () => {
  const first =
    "That fits with last night's drinks. Even two can fragment the second half of the night, when vivid dreams happen. Sleeping 9+ hours can also leave you groggy.\n\nIs anything on your mind?";
  const again =
    "That fits with last night's drinks. Even two can break up the second half of the night, when vivid dreams happen. Sleeping over 9 hours can also leave you groggy.\n\nIs anything on your mind?";
  assert.equal(joinTurnTexts([first, again]), again);
});

test("a short closing line after a tool call is kept with the answer", () => {
  const answer = "Your recovery is green and legs are fresh, so squats today make sense. Keep the top sets around RPE 8.";
  assert.equal(joinTurnTexts([answer, "The draft is ready to review."]), `${answer}\n\nThe draft is ready to review.`);
  assert.equal(joinTurnTexts(["", answer, "  "]), answer);
});
