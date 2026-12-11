import assert from "node:assert/strict";
import { test } from "node:test";
import { bestOf, checkMeasure, estimatedMax, goalProgress, prsOf, setLine, type TopSetInput } from "@/lib/exercises-core";
import { mergedAliases } from "@/lib/exercises";

const SQUAT = "squat-id";
const HANG = "hang-id";

const set = (date: string, exerciseId: string, weightLb: number | null, reps: number | null, sets = 1, seconds: number | null = null): TopSetInput => ({
  date,
  exerciseId,
  weightLb,
  reps,
  sets,
  seconds,
  note: null
});

const history = [set("2026-11-01", SQUAT, 255, 5), set("2026-11-08", SQUAT, 265, 3), set("2026-11-10", HANG, null, null, 3, 20)];

test("estimated max is Epley, and blank past 10 reps", () => {
  assert.equal(estimatedMax(275, 3), 303);
  assert.equal(estimatedMax(300, 1), 300);
  assert.equal(estimatedMax(135, 12), null);
});

test("a heavier set at the same reps is a PR, and so is a higher estimated max", () => {
  assert.deepEqual(prsOf(set("2026-11-19", SQUAT, 275, 3), history), ["most weight for 3 reps", "estimated max 303 lb"]);
  assert.deepEqual(prsOf(set("2026-11-19", SQUAT, 245, 3), history), []);
});

test("the first set of an exercise has nothing to beat", () => {
  assert.deepEqual(prsOf(set("2026-11-19", "bench-id", 185, 5), history), []);
});

test("a longer hold at as many sets is a PR", () => {
  assert.deepEqual(prsOf(set("2026-11-20", HANG, null, null, 3, 30), history), ["longest hold for 3 sets"]);
  assert.deepEqual(prsOf(set("2026-11-20", HANG, null, null, 3, 15), history), []);
});

test("weight goals are reached by a matching set, otherwise show the closest by estimated max", () => {
  const goal = { exerciseId: SQUAT, weightLb: 300, reps: 1, sets: 1, seconds: null };
  const open = goalProgress(goal, history);
  assert.equal(open.reached, false);
  assert.match(open.line, /best 255 lb × 5 \(2026-11-01\), 99% of the way/);
  assert.equal(goalProgress(goal, [...history, set("2026-11-27", SQUAT, 305, 1)]).reached, true);
  assert.match(goalProgress(goal, [set("2026-11-26", SQUAT, 275, 3)]).line, /estimated max 303 lb: within reach/);
});

test("hold goals need the sets and the seconds", () => {
  const goal = { exerciseId: HANG, weightLb: null, reps: null, sets: 3, seconds: 30 };
  assert.match(goalProgress(goal, history).line, /10 s to go/);
  assert.equal(goalProgress(goal, [set("2026-11-12", HANG, null, null, 1, 45)]).reached, false);
});

test("sets and goals must fit how the exercise is measured", () => {
  assert.equal(checkMeasure("weight_reps", { weightLb: 275, reps: 3, seconds: null }), null);
  assert.match(checkMeasure("weight_reps", { weightLb: null, reps: 3, seconds: null })!, /weight_lb/);
  assert.match(checkMeasure("hold", { weightLb: null, reps: 3, seconds: null })!, /seconds/);
  assert.match(checkMeasure("reps", { weightLb: 25, reps: 10, seconds: null })!, /bodyweight/);
});

test("the best set is the heaviest, with the highest estimated max beside it, and lines read plainly", () => {
  assert.deepEqual(bestOf(history.filter((item) => item.exerciseId === SQUAT)), { line: "265 lb × 3", date: "2026-11-08", maxLb: 265, estimatedMax: 298 });
  assert.deepEqual(bestOf([set("2026-11-15", SQUAT, 275, 3), set("2026-12-09", SQUAT, 295, 1)]), { line: "295 lb × 1", date: "2026-12-09", maxLb: 295, estimatedMax: 303 });
  assert.deepEqual(bestOf([set("2026-11-10", HANG, null, null, 3, 20)]), { line: "3 × 20 s", date: "2026-11-10", maxLb: null, estimatedMax: null });
  assert.equal(bestOf([]), null);
  assert.equal(setLine({ weightLb: null, reps: 20, sets: 2, seconds: null }), "2 × 20 reps");
  assert.equal(setLine({ weightLb: null, reps: null, sets: 3, seconds: 30 }), "3 × 30 s");
});

test("a merge keeps the other exercise's names as aliases, without repeats", () => {
  assert.deepEqual(mergedAliases({ name: "Back Squat", aliases: ["squat"] }, { name: "Squats", aliases: ["Squat", "back squat"] }), ["squat", "Squats"]);
});
