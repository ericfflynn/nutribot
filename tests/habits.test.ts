// Editing habit entries and habit frequency (lib/habits.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { bandsProblem, describeGoal, habitOn, habitOutcome, habitStreaks, habitTotal, normalizeDays, planHabitLogEdit, summarizeHabitDay, type Habit, type HabitLog } from "../lib/habits";

const reading: Habit = {
  id: "h-read",
  name: "Reading",
  description: null,
  measure: "minutes",
  unit: null,
  direction: "build",
  scaleGuide: null,
  goal: 15,
  bands: null,
  cutoff: null,
  cutoffWeeknights: false,
  days: [1, 2, 3, 4, 5], // weekdays
  active: true
};

const drinks: Habit = { ...reading, id: "h-drinks", name: "Alcohol", measure: "count", unit: "drinks", direction: "limit", goal: 1, days: null };

function log(id: string, habit: Habit, date: string, amount: number): HabitLog {
  return { id, habitId: habit.id, date, amount, details: null, startedAt: null, endedAt: null, createdAt: `${date} 20:00` };
}

test("editing a use onto a day with a 'none' replaces the none, not duplicates", () => {
  const plan = planHabitLogEdit({ amount: 2 }, "edited", [
    { id: "none", amount: 0 },
    { id: "edited", amount: 1 }
  ]);
  assert.deepEqual(plan, { removeIds: ["none"] });
});

test("editing an entry to 'none' on a day that has a use is refused", () => {
  const plan = planHabitLogEdit({ amount: 0 }, "edited", [{ id: "use", amount: 2 }]);
  assert.ok("error" in plan);
});

test("editing an entry in place never touches itself", () => {
  assert.deepEqual(planHabitLogEdit({ amount: 0 }, "edited", [{ id: "edited", amount: 3 }]), { removeIds: [] });
  assert.deepEqual(planHabitLogEdit({ amount: 3 }, "edited", [{ id: "edited", amount: 0 }]), { removeIds: [] });
});

test("outcomes are recomputed from the edited logs", () => {
  const date = "2026-10-12"; // a Monday
  const before = summarizeHabitDay([drinks], date, [log("a", drinks, date, 3)])[0];
  assert.equal(habitOutcome(before), "miss-2");
  const after = summarizeHabitDay([drinks], date, [log("a", drinks, date, 1)])[0];
  assert.equal(habitOutcome(after), "met");
});

test("a day off the habit's frequency is 'off', not missed", () => {
  const saturday = "2026-10-10";
  const monday = "2026-10-12";
  assert.equal(habitOutcome(summarizeHabitDay([reading], saturday, [])[0]), "off");
  assert.equal(habitOutcome(summarizeHabitDay([reading], monday, [])[0]), "unknown");
  // Reading on a day off is a bonus.
  assert.equal(habitOutcome(summarizeHabitDay([reading], saturday, [log("r", reading, saturday, 20)])[0]), "met");
});

test("days normalize to sorted weekdays, or null for every day", () => {
  assert.deepEqual(normalizeDays([5, 1, 3, 3]), [1, 3, 5]);
  assert.equal(normalizeDays([0, 1, 2, 3, 4, 5, 6]), null);
  assert.equal(normalizeDays([]), null);
  assert.equal(normalizeDays(null), null);
});

test("one of a counted unit reads singular", async () => {
  const { formatHabitAmount } = await import("../lib/habits");
  assert.equal(formatHabitAmount({ measure: "count", unit: "drinks" }, 1), "1 drink");
  assert.equal(formatHabitAmount({ measure: "count", unit: "drinks" }, 2), "2 drinks");
});

test("color bands pick the miss for a limit habit", () => {
  const gaming: Habit = { ...reading, id: "h-game", name: "Gaming", direction: "limit", goal: 0, bands: { orange: 60, red: 90 }, days: null };
  const outcome = (minutes: number) => habitOutcome(summarizeHabitDay([gaming], "2026-10-31", [log("g", gaming, "2026-10-31", minutes)])[0]);
  assert.equal(outcome(0), "met");
  assert.equal(outcome(30), "miss-1");
  assert.equal(outcome(60), "miss-1");
  assert.equal(outcome(75), "miss-2");
  assert.equal(outcome(90), "miss-2");
  assert.equal(outcome(91), "miss-3");
  assert.equal(describeGoal(gaming), "None, orange over 1h, red over 1h 30m");
});

test("color bands pick the miss for a build habit", () => {
  const banded: Habit = { ...reading, goal: 20, bands: { orange: 10, red: 1 }, days: null };
  const outcome = (minutes: number) => habitOutcome(summarizeHabitDay([banded], "2026-10-31", [log("r", banded, "2026-10-31", minutes)])[0]);
  assert.equal(outcome(20), "met");
  assert.equal(outcome(15), "miss-1");
  assert.equal(outcome(5), "miss-2");
  assert.equal(outcome(0), "miss-3");
});

test("color bands must fit the goal", () => {
  const limit = { measure: "minutes", direction: "limit", goal: 60 } as const;
  assert.equal(bandsProblem({ ...limit, bands: { orange: 90, red: 120 } }), null);
  assert.ok(bandsProblem({ ...limit, bands: { orange: 30, red: 120 } }));
  assert.ok(bandsProblem({ ...limit, bands: { orange: 90, red: 90 } }));
  assert.ok(bandsProblem({ ...limit, goal: null, bands: { orange: 90, red: 120 } }));
  assert.ok(bandsProblem({ measure: "minutes", direction: "build", goal: 20, bands: { orange: 25, red: 1 } }));
});

test("streaks count goal-met days in a row; unlogged days are skipped, misses break them", () => {
  const none: Habit = { ...reading, id: "h-none", name: "Nicotine", measure: "intensity", direction: "limit", goal: 0, days: null, scaleGuide: "1 light" };
  const log = (date: string, amount: number): HabitLog => ({ id: `${date}-${amount}`, habitId: "h-none", amount, details: null, startedAt: null, endedAt: null, date, createdAt: "" });
  const logs = [
    log("2026-11-01", 0), log("2026-11-02", 0), log("2026-11-03", 0), // 3 met
    log("2026-11-04", 2), // a miss breaks it
    log("2026-11-05", 0), log("2026-11-07", 0) // Nov 6 not logged: skipped
  ];
  assert.deepEqual(habitStreaks(none, logs, "2026-11-01", "2026-11-08"), { current: 2, best: 3 });
  assert.deepEqual(habitStreaks(none, [], "2026-11-01", "2026-11-08"), { current: 0, best: 0 });
});

test("a changed goal judges days from the change on; older days keep their rule", () => {
  const gaming: Habit = {
    ...reading,
    id: "h-gaming",
    name: "Gaming",
    direction: "limit",
    goal: 0,
    days: null,
    rules: [
      { from: "2026-10-31", direction: "limit", goal: 60, bands: null, cutoff: null, cutoffWeeknights: false, days: null },
      { from: "2026-11-19", direction: "limit", goal: 0, bands: null, cutoff: null, cutoffWeeknights: false, days: null }
    ]
  };
  const before = "2026-11-12";
  const after = "2026-11-20";
  assert.equal(habitOutcome(summarizeHabitDay([gaming], before, [log("g1", gaming, before, 40)])[0]), "met");
  assert.notEqual(habitOutcome(summarizeHabitDay([gaming], after, [log("g2", gaming, after, 40)])[0]), "met");
  // A log dated before the first version uses the first version.
  assert.equal(habitOn(gaming, "2026-10-01").goal, 60);
  // Without versions loaded, the current fields judge.
  assert.equal(habitOn({ ...gaming, rules: undefined }, before).goal, 0);
});

test("a habit's total over a week: amount, days used, none or not logged", () => {
  const logs = [log("a", drinks, "2026-12-07", 0), log("b", drinks, "2026-12-11", 3), log("c", drinks, "2026-12-12", 2), log("d", drinks, "2026-12-12", 1)];
  assert.equal(habitTotal(drinks, logs, "2026-12-07", "2026-12-13"), "6 drinks");
  assert.equal(habitTotal(drinks, logs, "2026-12-07", "2026-12-08"), "None");
  assert.equal(habitTotal(drinks, logs, "2026-12-01", "2026-12-06"), "Not logged");
  const vape: Habit = { ...drinks, id: "h-vape", name: "Vaping", measure: "intensity", unit: null, goal: 0 };
  assert.equal(habitTotal(vape, [log("e", vape, "2026-12-11", 1), log("f", vape, "2026-12-12", 2)], "2026-12-07", "2026-12-13"), "2 days");
  assert.equal(habitTotal(reading, [log("g", reading, "2026-12-08", 30), log("h", reading, "2026-12-09", 45)], "2026-12-07", "2026-12-13"), "1h 15m");
});
