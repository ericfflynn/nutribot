import assert from "node:assert/strict";
import { test } from "node:test";
import { describeProfile, dueSections, formatProblem, parseSection, sectionChanges, wordCount, type ProfileEntry } from "@/lib/profile-core";

// Made-up profile text.
const entry = (section: ProfileEntry["section"], body: string, checkedAt: string): ProfileEntry => ({ section, body, updatedAt: checkedAt, checkedAt });

test("profile: check-ins come due on each section's rhythm", () => {
  const entries = [
    entry("now", "A launch runs through mid-December.", "2026-11-27T09:00"),
    entry("goals", "Get leaner by spring.", "2026-11-27T09:00"),
    entry("what_works", "Straight talk.", "2026-01-01T09:00")
  ];
  assert.deepEqual(dueSections(entries, "2026-12-03"), []);
  assert.deepEqual(dueSections(entries, "2026-12-04"), ["now"]);
  assert.deepEqual(dueSections(entries, "2026-12-27"), ["now", "goals"]);
});

test("profile: a section is labeled points, details under their point", () => {
  const body = "Work: The launch runs through mid-December.\nJordan: More time together.\n- Plan one real date a week.\n  - Ask about her day first.\nKnee: Sore after long runs.";
  assert.deepEqual(parseSection(body), [
    { label: "Work", text: "The launch runs through mid-December.", subs: [] },
    { label: "Jordan", text: "More time together.", subs: ["Plan one real date a week.", "Ask about her day first."] },
    { label: "Knee", text: "Sore after long runs.", subs: [] }
  ]);
  assert.equal(formatProblem(body), null);
  assert.match(formatProblem("Work: fine.\nNo label here, just a sentence.")!, /needs a short label/);
  assert.match(formatProblem("- starts with a detail")!, /point above/);
});

test("profile: text from before the format still reads, a point per line", () => {
  assert.deepEqual(parseSection("- You want a raise.\n- You're quitting."), [
    { label: null, text: "You want a raise.", subs: [] },
    { label: null, text: "You're quitting.", subs: [] }
  ]);
  assert.deepEqual(parseSection("One paragraph. Two sentences.\n\nAnother."), [
    { label: null, text: "One paragraph. Two sentences.", subs: [] },
    { label: null, text: "Another.", subs: [] }
  ]);
});

test("profile: a change shows the points that go and come", () => {
  const before = "Work: A launch runs through mid-December.\nSleep: Taking the hit.\nWeekends: For rest.";
  const after = "Work: The launch shipped Dec 4.\nWeekends: For rest.";
  const { removed, added } = sectionChanges(before, after);
  assert.deepEqual(removed.map((point) => point.label), ["Work", "Sleep"]);
  assert.deepEqual(added, [{ label: "Work", text: "The launch shipped Dec 4.", subs: [] }]);
  assert.equal(sectionChanges(null, "Work: New.").added.length, 1);
});

test("profile: the context block lists every section, empty ones too", () => {
  const block = describeProfile([entry("now", "A launch runs through mid-December.", "2026-11-27T09:00")], "2026-12-05");
  assert.match(block, /## Direction\n\(not written yet\)/);
  assert.match(block, /## Now \(last checked 2026-11-27, check-in due\)\nA launch/);
  assert.equal(wordCount("  one two\nthree "), 3);
});
