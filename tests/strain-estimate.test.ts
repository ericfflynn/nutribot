import assert from "node:assert/strict";
import test from "node:test";
import { dayStrain, strainWorkoutsByDay, workoutStrain } from "../lib/health/scores";
import { estimatedWorkout } from "../lib/health/zone-estimate";
import type { HealthDay, HealthWorkout } from "../lib/health/queries";

const lift = {
  id: "estimated:a", day: "2026-12-30", startedAt: "2026-12-30T00:00", name: "Pull", activeMinutes: 60, calories: null, avgHr: null, distanceMiles: null, steps: null,
  rpe: 6, ignored: false, hrLightMinutes: 17, hrModerateMinutes: 33, hrVigorousMinutes: 10, hrPeakMinutes: 0, estimate: "From your 14 strength sessions."
} satisfies HealthWorkout;

test("a workout without the watch counts in the day's strain, even with no watch data", () => {
  const day = { day: "2026-12-30", steps: 100, zoneMinutesFatBurn: null, zoneMinutesCardio: null, zoneMinutesPeak: null } as HealthDay;
  assert.equal(workoutStrain(lift), 11.9);
  assert.ok(dayStrain(day)! < 1);
  assert.ok(dayStrain(day, [lift])! >= 11.9);
  assert.equal(dayStrain(undefined, [lift]), 11.9);
  assert.equal(dayStrain(undefined, []), null);
  // A watch workout alone still doesn't score a day the watch has no totals for.
  assert.equal(dayStrain(undefined, [{ ...lift, estimate: undefined }]), null);
});

test("watch and estimated workouts share the day", () => {
  assert.equal(strainWorkoutsByDay([{ ...lift, id: "w" }], [lift]).get("2026-12-30")!.length, 2);
});

test("the strain on a draft card is the strain the saved workout scores", () => {
  const estimate = { minutes: { light: 17, moderate: 33, vigorous: 10, peak: 0 }, duration: 60, basis: "From your 14 strength sessions." };
  const drafted = estimatedWorkout({ id: "a", day: "2026-12-30", name: "Pull", rpe: 6 }, estimate);
  assert.deepEqual(drafted, lift);
  assert.equal(workoutStrain(drafted), dayStrain(undefined, [drafted]));
});
