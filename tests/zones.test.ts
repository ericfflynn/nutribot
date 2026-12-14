import assert from "node:assert/strict";
import { test } from "node:test";
import { zonePace } from "@/lib/health/zones";

test("zone pace: Monday morning starts on pace", () => {
  assert.deepEqual(zonePace(0, 150, 0), { status: "on_pace", behind: 0 });
});

test("zone pace: behind by the share of finished days", () => {
  // Thursday with Mon-Wed over: 3/7 of 150 is 64.
  assert.deepEqual(zonePace(40, 150, 3), { status: "behind", behind: 24 });
  assert.deepEqual(zonePace(70, 150, 3), { status: "on_pace", behind: 0 });
});

test("zone pace: the goal reached is done", () => {
  assert.deepEqual(zonePace(25, 25, 2), { status: "done", behind: 0 });
});

test("zone estimates for a workout without the watch come from similar watch workouts", async () => {
  const { estimateZones } = await import("../lib/health/zone-estimate");
  // Made-up history: strength at RPE 7-8 runs harder than at RPE 4.
  const hard = (rpe: number) => ({ workoutType: "strength" as const, rpe, minutes: 60, zones: { light: 10, moderate: 30, vigorous: 18, peak: 2 } });
  const easy = { workoutType: "strength" as const, rpe: 4, minutes: 50, zones: { light: 30, moderate: 18, vigorous: 2, peak: 0 } };
  const history = [hard(7), hard(8), hard(8), easy, easy, easy];
  const estimate = estimateZones({ workoutType: "strength", rpe: 7, durationMin: 30 }, history)!;
  assert.deepEqual(estimate.minutes, { light: 5, moderate: 15, vigorous: 9, peak: 1 });
  assert.match(estimate.basis, /3 strength sessions at RPE 6-8.*30 min as logged/);
  // No length given: their usual for the matches.
  const easier = estimateZones({ workoutType: "strength", rpe: 5, durationMin: null }, history)!;
  assert.equal(easier.duration, 50);
  assert.match(easier.basis, /3 strength sessions at RPE 4-6.*your usual/);
  // Too few at a similar effort: every session of the type.
  const all = estimateZones({ workoutType: "strength", rpe: 10, durationMin: null }, history)!;
  assert.match(all.basis, /6 strength sessions with/);
  assert.equal(estimateZones({ workoutType: "run", rpe: 2, durationMin: 20 }, history), null);
});
