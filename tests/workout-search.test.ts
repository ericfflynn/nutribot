import assert from "node:assert/strict";
import test from "node:test";
import { findWorkouts } from "../lib/workout-search";
import { TRACKED_MUSCLES, activityCategoriesOf, loadOf, suggestNext, targetOf, type FitbitWorkout, type TrainedSession, type WorkoutSession } from "../lib/workouts";

const watch = (id: string, day: string, type: string, activeMinutes: number, extra: Partial<FitbitWorkout> = {}) =>
  ({ id, day, type, name: type, startedAt: `${day}T10:00`, endedAt: `${day}T11:00`, activeMinutes, avgHr: 120, calories: 100, sessionId: null, mergedIds: [], ignored: false, ...extra }) as FitbitWorkout;
const logged = (id: string, date: string, extra: Partial<WorkoutSession> = {}): WorkoutSession => ({
  id, date, name: id, workoutType: "strength", muscleGroups: ["Quads"], muscleIntensity: {}, rpe: 6, durationMin: null, matchStatus: "linked", healthRecordKey: null, notes: null, ...extra
});
const workouts = [
  watch("w1", "2026-07-01", "WALKING", 90),
  watch("w2", "2026-12-01", "WALKING", 30),
  watch("w3", "2026-12-02", "WALKING", 300, { ignored: true }),
  watch("w4", "2026-12-03", "WEIGHTS", 60, { sessionId: "s4" })
];
const sessions = [logged("s4", "2026-12-03", { rpe: 8 }), logged("s5", "2026-12-04", { matchStatus: "untracked", muscleGroups: ["Lats"], durationMin: 45 })];
const ids = (filter: Parameters<typeof findWorkouts>[3]) => findWorkouts(workouts, sessions, [], filter).rows.map((row) => row.workout?.id ?? row.session!.id);

test("workout lookup filters and sorts across the whole history", () => {
  assert.deepEqual(ids({ limit: 10 }), ["s5", "w4", "w3", "w2", "w1"]);
  assert.deepEqual(ids({ workoutType: "walk", sort: "longest", limit: 1 }), ["w1"]); // not the ignored one
  assert.deepEqual(ids({ muscle: "Legs", limit: 10 }), ["w4"]);
  assert.deepEqual(ids({ sort: "hardest", limit: 1 }), ["w4"]);
  assert.deepEqual(ids({ unlabeledOnly: true, limit: 10 }), ["w2", "w1"]);
  assert.equal(findWorkouts(workouts, sessions, [], { limit: 2 }).total, 5);
  const pilates = logged("p", "2026-12-05", { workoutType: "pilates", muscleGroups: ["Core"], matchStatus: "untracked" });
  assert.deepEqual(findWorkouts([], [...sessions, pilates], [], { muscle: "Hips", limit: 5 }).rows.map((row) => row.session!.id), ["p"]);
});

const hit = (muscleGroups: TrainedSession["muscleGroups"], workoutType?: TrainedSession["workoutType"], rpe = 2): TrainedSession => ({ date: "2026-12-30", muscleGroups, muscleIntensity: {}, rpe, workoutType });

test("groin and hips: one light hit covers the week, pilates counts, legs doesn't", () => {
  assert.ok(TRACKED_MUSCLES.includes("Groin") && TRACKED_MUSCLES.includes("Hips"));
  assert.equal(targetOf("Groin"), 1);
  assert.equal(targetOf("Quads"), 4);
  assert.equal(loadOf([hit(["Mobility", "Groin"], "other")], "Groin", "2026-12-30").points, 1);
  assert.equal(loadOf([hit(["Core"], "pilates")], "Hips", "2026-12-30").points, 1);
  assert.equal(loadOf([hit(["Legs"], "strength", 8)], "Groin", "2026-12-30").points, 0);
});

test("groin and hips never make a stretch strength, or take over next up", () => {
  assert.deepEqual(activityCategoriesOf("other", ["Mobility", "Groin", "Hips"]), ["mobility"]);
  assert.deepEqual(activityCategoriesOf("strength", ["Quads", "Groin"]), ["strength"]);
  const next = suggestNext([], "2026-12-30");
  assert.ok(!next.pick?.accessory.some((muscle) => muscle === "Groin" || muscle === "Hips"));
});
