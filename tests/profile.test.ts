import assert from "node:assert/strict";
import { test } from "node:test";
import { describeProfile, dueSections, sectionChanges, wordCount, type ProfileEntry } from "@/lib/profile-core";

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

test("profile: a change shows the sentences that go and come", () => {
  const before = "A launch runs through mid-December. Sleep is taking the hit. Weekends are for rest.";
  const after = "The launch shipped Dec 4. Weekends are for rest.";
  assert.deepEqual(sectionChanges(before, after), {
    removed: ["A launch runs through mid-December.", "Sleep is taking the hit."],
    added: ["The launch shipped Dec 4."]
  });
  assert.deepEqual(sectionChanges(null, "New one.\nSecond line."), { removed: [], added: ["New one.", "Second line."] });
});

test("profile: the context block lists every section, empty ones too", () => {
  const block = describeProfile([entry("now", "A launch runs through mid-December.", "2026-11-27T09:00")], "2026-12-05");
  assert.match(block, /## Direction\n\(not written yet\)/);
  assert.match(block, /## Now \(last checked 2026-11-27, check-in due\)\nA launch/);
  assert.equal(wordCount("  one two\nthree "), 3);
});
