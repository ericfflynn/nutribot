// The chat's look at itself (lib/app-map.ts): the map comes from the code, and
// the code it can read is only the app's own.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildAppMap } from "../scripts/app-map";
import { codeFiles, describeMap, inspectTools, inspectedInHistory, readCode, saysNo, searchCode } from "../lib/app-map";
import { feedbackTools } from "../lib/feedback";

const map = buildAppMap();
const on = (action: string) => map.screens.filter((screen) => screen.parts.some((key) => map.parts[key].actions.includes(action))).map((screen) => screen.path);

test("every action a screen uses is on the map, under the right screens", () => {
  assert.deepEqual(on("labelWorkoutAction"), ["/", "/training"]);
  assert.deepEqual(on("mergeWorkoutsAction"), ["/training"]);
  assert.deepEqual(on("deleteWorkoutSessionAction"), ["/training"]);
  assert.deepEqual(on("addWaterAction"), ["/"]);
  // Anything not reached is unused, or the tracing broke.
  assert.deepEqual(Object.keys(map.actions).filter((action) => !on(action).length), ["setHabitDayAction"]);
});

test("the text names the buttons, and gestures through their comments", () => {
  const text = describeMap(map);
  for (const words of ['"Label"', '"Merge"', "Confirm delete", "Snooze 1 hr", "Pulling down from the top", "/api/cron/reminders (scheduled 24 times a day)"]) assert.ok(text.includes(words), words);
});

test("a new button shows up with nothing else changed", () => {
  const root = mkdtempSync(join(tmpdir(), "app-map-"));
  for (const item of ["app", "vercel.json"]) cpSync(item, join(root, item), { recursive: true });
  const file = join(root, "app/weight-row.tsx");
  writeFileSync(file, readFileSync(file, "utf8").replace("export function WeightRow", "// Plays a gong.\nfunction Gong() {\n  return <button type=\"button\">Ring the gong</button>;\n}\n\nexport function WeightRow").replace("return (", "const gong = <Gong />;\n  void gong;\n  return ("));
  const text = describeMap(buildAppMap(root));
  assert.match(text, /## On Today\n[\s\S]*Gong [^\n]*Plays a gong\.\n {2}has "Ring the gong"/);
});

test("only the app's own source can be read", () => {
  for (const file of [".env.local", "../nutribot/.env.local", "app/../.env.local", "lib/../../secrets.ts", "/etc/passwd", "backups/nutribot.dump", "generated/app-map.json"]) assert.equal(readCode(file), null, file);
  assert.ok(codeFiles().every((file) => /^(app|lib)\/[^.][^:]*\.tsx?$/.test(file) && !file.includes("..")));
  assert.match(readCode("lib/app-map.ts", 3)!, /\n3: /);
});

test("a search finds how something works, even when a word isn't there", () => {
  assert.ok(searchCode("untracked workout zone estimate xylophone").slice(0, 3).some((item) => item.file === "lib/health/zone-estimate.ts"));
  assert.deepEqual(searchCode("xylophone"), []);
});

test("saying no is caught, ordinary talk isn't", () => {
  for (const reply of [
    "I can't estimate heart rate or zone minutes for a workout the watch didn't record.",
    "So I can't do it from chat.",
    "I don't have a tool for that.",
    "The app doesn't track that yet.",
    "There's no snooze button on that screen."
  ]) assert.ok(saysNo(reply), reply);
  for (const reply of ["I can't tell which day you mean.", "The draft is ready.", "You can't out-train bad sleep.", "I couldn't find a past orzo meal, so these are fresh estimates."]) {
    assert.ok(!saysNo(reply), reply);
  }
});

test("a feature request waits for a look at the app; a bug doesn't", async () => {
  const inspected = { done: false };
  const drafts: unknown[] = [];
  const draft = feedbackTools({ db: null as never, userName: "Demo", inspected, resolveDraftId: () => ({ id: "d" }), putDraft: (item) => drafts.push(item) }).find((item) => item.name === "draft_feedback")!;
  const ask = (kind: string) => draft.handler({ kind, area: "training", title: "T", details: "D", feedback_id: null, status: "open" } as never, {}) as Promise<{ isError?: boolean }>;
  assert.ok((await ask("idea")).isError);
  assert.ok(!(await ask("bug")).isError);
  await inspectTools(inspected, () => []).find((item) => item.name === "get_app_code")!.handler({ search: "zone estimate" } as never, {});
  assert.ok(inspected.done);
  assert.ok(!(await ask("idea")).isError);
  assert.equal(drafts.length, 2);
});

test("a look in a recent reply still counts", () => {
  const turn = (tool: string, fullLookups: boolean) => ({ role: "assistant" as const, text: "", fullLookups, lookups: [{ tool, input: {}, result: "" }] });
  assert.ok(inspectedInHistory([turn("get_app_map", true)]));
  assert.ok(!inspectedInHistory([turn("get_app_map", false), turn("get_app_docs", true)]));
});
