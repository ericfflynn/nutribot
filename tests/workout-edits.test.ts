import assert from "node:assert/strict";
import test from "node:test";
import { searchDocs } from "../lib/brain-app";
import { overwriteWorkoutSession, repeatedSession, type WorkoutSession } from "../lib/workouts";

const saved: WorkoutSession = {
  id: "a",
  date: "2026-12-30",
  name: "Pull",
  workoutType: "strength",
  muscleGroups: ["Lats", "Biceps"],
  muscleIntensity: {},
  rpe: 6,
  durationMin: null,
  matchStatus: "untracked",
  healthRecordKey: null,
  notes: null
};

test("a new draft of a saved workout is spotted, in any muscle order", () => {
  assert.equal(repeatedSession({ date: "2026-12-30", workoutType: "strength", muscleGroups: ["Biceps", "Lats"] }, [saved])?.id, "a");
  assert.equal(repeatedSession({ date: "2026-12-29", workoutType: "strength", muscleGroups: ["Biceps", "Lats"] }, [saved]), null);
  assert.equal(repeatedSession({ date: "2026-12-30", workoutType: "run", muscleGroups: ["Cardio"] }, [saved]), null);
});

test("an edit updates the saved workout in place, scoped to its owner", async () => {
  const calls: { sql: string; values: unknown[] }[] = [];
  const db = { query: async (sql: string, values: unknown[]) => (calls.push({ sql, values }), { rowCount: 1, rows: [] }) } as never;
  const input = {
    date: "2026-12-30", rawText: "an hour", name: "Pull", workoutType: "strength" as const, muscleGroups: saved.muscleGroups, muscleIntensity: {},
    rpe: 6, durationMin: 60, notes: "", timeHint: null, untracked: true, healthRecordKey: "stale", linkedBy: "auto" as const
  };
  assert.equal(await overwriteWorkoutSession(db, "demo", "a", input), true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /update public\.workout_sessions[\s\S]*where id = \$1 and user_name = \$2/);
  assert.deepEqual(calls[0].values.slice(0, 2), ["a", "demo"]);
  assert.equal(calls[0].values[7], 60);
  // Untracked: the watch link goes with it.
  assert.deepEqual(calls[0].values.slice(8, 11), ["untracked", null, null]);
});

test("the chat's docs search finds the zone estimates by the words it used", () => {
  assert.ok(searchDocs("untracked workout heart rate zone estimate").length);
});
