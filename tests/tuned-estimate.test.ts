import assert from "node:assert/strict";
import test from "node:test";
import { dayStrain, workoutStrain } from "../lib/health/scores";
import { cleanTuned, tunedFrom, withTuned } from "../lib/health/tuned";
import { estimatedWorkout, listZoneEstimates } from "../lib/health/zone-estimate";
import { overwriteWorkoutSession, saveWorkoutSession, type WorkoutSessionInput } from "../lib/workouts";

const zones = { light: 17, moderate: 33, vigorous: 10, peak: 0 };
const lift = estimatedWorkout({ id: "a", day: "2026-12-30", name: "Pull", rpe: 6 }, { minutes: zones, duration: 60, basis: "Basis." });

test("a strain they set is the workout's strain, and the day's", () => {
  for (const strain of [0, 4.5, 11.9, 14, 20.9]) {
    const tuned = withTuned(lift, { strain });
    assert.equal(workoutStrain(tuned), strain);
    assert.equal(dayStrain(undefined, [tuned]), strain);
    assert.equal(tuned.hrModerateMinutes, 33);
  }
});

test("zone minutes they set move the strain, until strain is set too", () => {
  const harder = tunedFrom({ vigorous: 25 }, zones)!;
  assert.deepEqual(harder, { zones: { ...zones, vigorous: 25 } });
  assert.ok(workoutStrain(withTuned(lift, harder))! > workoutStrain(lift)!);
  assert.equal(workoutStrain(withTuned(lift, tunedFrom({ vigorous: 25, strain: 9 }, zones))), 9);
});

test("the estimate's own numbers, blanks and nonsense are no tuning", () => {
  assert.equal(tunedFrom({ ...zones }, zones), null);
  assert.equal(tunedFrom({ strain: null, light: Number.NaN, peak: -3 }, zones), null);
  assert.equal(cleanTuned({ strain: "12", zones: { light: 1 } }), null);
  assert.deepEqual(cleanTuned({ strain: 25, zones: { light: 1.4, moderate: 2, vigorous: 3, peak: 9999 } }), {
    strain: 20.9,
    zones: { light: 1, moderate: 2, vigorous: 3, peak: 600 }
  });
});

test("their numbers replace the estimate wherever estimates are listed", async () => {
  const watched = Array.from({ length: 3 }, () => ({ day: "2026-12-01", workoutType: "strength", rpe: 6, minutes: 60, ...zones }));
  const saved = { id: "s", day: "2026-12-30", name: "Pull", workoutType: "strength", rpe: 6, durationMin: 60 };
  const list = (tuned: unknown) =>
    listZoneEstimates({ query: async (sql: string) => ({ rows: sql.includes("workout_ignores") ? [] : sql.includes("health_workouts") ? watched : [{ ...saved, tuned }] }) } as never, "Demo", "2026-12-28", "2026-12-30");
  assert.equal((await list(null))[0].hrVigorousMinutes, 10);
  const [workout] = await list({ zones: { ...zones, vigorous: 20 }, strain: 15 });
  assert.equal(workout.hrVigorousMinutes, 20);
  assert.equal(workoutStrain(workout), 15);
  assert.ok(workout.tuned);
});

test("saving keeps their numbers only on a workout without the watch", async () => {
  const input = { date: "2026-12-30", rawText: "", name: "Pull", workoutType: "strength", muscleGroups: ["Lats"], muscleIntensity: {}, rpe: 6, durationMin: 60, notes: "", timeHint: null, untracked: true, healthRecordKey: null, linkedBy: null, tuned: { strain: 14 } } as WorkoutSessionInput;
  const seen: unknown[] = [];
  const db = { query: async (sql: string, values: unknown[]) => {
    assert.equal(Math.max(...[...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]))), values.length);
    seen.push(values.at(-1));
    return { rows: [{ id: "x" }], rowCount: 1 };
  } };
  await saveWorkoutSession(db as never, "Demo", input);
  await overwriteWorkoutSession(db as never, "Demo", "x", input);
  await overwriteWorkoutSession(db as never, "Demo", "x", { ...input, untracked: false });
  assert.deepEqual(seen, ['{"strain":14}', '{"strain":14}', null]);
});
