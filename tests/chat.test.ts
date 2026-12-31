// Which drafts the chat brain sees as open and as already saved (lib/chat.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Draft } from "../lib/brain";
import { deletedDraftsFrom, openDraftsFrom, savedDraftsFrom, type ChatMessage } from "../lib/chat";

const journal = (id: string, savedId: string | null): Draft => ({
  type: "journal",
  id,
  date: "2026-10-17",
  kind: "evening",
  body: "Long day.",
  ratings: { mood: 3, energy: null, stress: null, soreness: null },
  tags: [],
  saved_id: savedId
});

const reply = (id: string, drafts: Draft[]): ChatMessage => ({ id, role: "assistant", content: "", drafts, createdAt: "" });

test("a saved draft leaves the open drafts and shows as saved, with its id", () => {
  const messages = [reply("1", [journal("a", null)]), reply("2", [journal("a", "entry-1"), journal("b", null)])];
  assert.deepEqual(
    openDraftsFrom(messages).map((draft) => draft.id),
    ["b"]
  );
  assert.deepEqual(
    savedDraftsFrom(messages).map((draft) => [draft.id, draft.saved_id]),
    [["a", "entry-1"]]
  );
});

test("only the newest version of a draft counts", () => {
  // Revised after the first version was shown; the revision isn't saved.
  const messages = [reply("1", [journal("a", "entry-1")]), reply("2", [journal("a", null)])];
  assert.equal(savedDraftsFrom(messages).length, 0);
  assert.equal(openDraftsFrom(messages).length, 1);
});

test("a workout deleted after it was saved is reported as deleted, once, however old the reply", async () => {
  const workout = (id: string, savedId: string | null) => ({ type: "workout", id, saved_id: savedId }) as Draft;
  const messages = [
    reply("1", [workout("a", "gone"), workout("b", "kept"), workout("c", null)]),
    ...["2", "3", "4", "5"].map((id) => reply(id, [])),
    reply("6", [journal("j", "entry-1")])
  ];
  const asked: unknown[] = [];
  const db = { query: async (_sql: string, values: unknown[]) => (asked.push(values), { rows: [{ id: "kept" }] }) };
  const deleted = await deletedDraftsFrom(db as never, "Demo", messages);
  assert.deepEqual(deleted.map((draft) => draft.id), ["a"]);
  assert.deepEqual(asked, [["Demo", ["gone", "kept"]]]);
});

test("nothing saved means no lookup for deleted records", async () => {
  const db = { query: async () => assert.fail("no query expected") };
  assert.deepEqual(await deletedDraftsFrom(db as never, "Demo", [reply("1", [journal("j", "entry-1")])]), []);
});
