// A workout logged as no watch, and a recording that turns up for it later.
import assert from "node:assert/strict";
import test from "node:test";
import { listZoneEstimates } from "../lib/health/zone-estimate";
import { weekItems } from "../lib/training-week";
import { answerSameWorkout, sameWorkoutQuestions, splitKinds, type FitbitWorkout, type WorkoutSession } from "../lib/workouts";

const day = "2026-12-30";
const watch = (id: string, start: string, end: string, more: Partial<FitbitWorkout> = {}) =>
  ({ id, day, startedAt: `${day}T${start}`, endedAt: `${day}T${end}`, type: "WEIGHTLIFTING", name: "Weights", activeMinutes: 50, avgHr: 120, calories: 300, sessionId: null, mergedIds: [], ignored: false, ...more }) as FitbitWorkout;
const logged = (more: Partial<WorkoutSession> = {}) =>
  ({ id: "s", date: day, name: "Pull", workoutType: "strength", muscleGroups: ["Lats"], muscleIntensity: {}, rpe: 6, durationMin: 60, matchStatus: "untracked", healthRecordKey: null, notes: null, linkedBy: null, hintStart: null, hintEnd: null, loggedAt: `${day}T19:00`, ...more }) as WorkoutSession;
const asks = (session: WorkoutSession, ...workouts: FitbitWorkout[]) => sameWorkoutQuestions([session], workouts).get(session.id)?.id ?? null;

test("asks only about a recording that fits", () => {
  const afternoon = watch("a", "14:00", "15:00");
  assert.equal(asks(logged(), afternoon), "a");
  assert.equal(asks(logged({ hintStart: "13:00", hintEnd: "15:00" }), afternoon), "a");
  assert.equal(asks(logged({ hintStart: "06:00", hintEnd: "08:00" }), afternoon), null);
  assert.equal(asks(logged({ loggedAt: `${day}T13:00` }), afternoon), null, "started after it was logged");
  assert.equal(asks(logged({ workoutType: "run" }), afternoon), null);
  assert.equal(asks(logged(), { ...afternoon, ignored: true }), null);
  assert.equal(asks(logged(), { ...afternoon, sessionId: "other" }), null);
  assert.equal(asks(logged({ matchStatus: "pending" }), afternoon), null, "the watch was worn: it links by itself");
  assert.equal(asks(logged({ linkedBy: "user" }), afternoon), null, "already answered no");
});

test("one recording is asked about once", () => {
  const found = sameWorkoutQuestions([logged(), logged({ id: "t" })], [watch("a", "14:00", "15:00")]);
  assert.deepEqual([...found.keys()], ["s"]);
});

test("until it's answered only the recording counts; after no, both do", async () => {
  const history = Array.from({ length: 3 }, () => ({ day: "2026-12-01", workoutType: "strength", rpe: 6, minutes: 60, light: 15, moderate: 30, vigorous: 10, peak: 0 }));
  const estimates = (session: WorkoutSession, workouts: FitbitWorkout[]) =>
    listZoneEstimates({ query: async (sql: string) => ({ rows: sql.includes("workout_ignores") ? workouts : sql.includes("health_workouts") ? history : [{ ...session, day }] }) } as never, "Demo", day, day);
  const recording = watch("a", "14:00", "15:00");
  assert.equal((await estimates(logged(), [])).length, 1);
  assert.equal((await estimates(logged(), [recording])).length, 0);
  assert.equal((await estimates(logged({ linkedBy: "user" }), [recording])).length, 1);
});

test("it's one session in the split and the week list meanwhile", () => {
  const recording = watch("a", "14:00", "15:00");
  assert.equal(splitKinds([logged()], [recording], day, day).length, 1);
  assert.equal(splitKinds([logged({ linkedBy: "user" })], [recording], day, day).length, 2);
  assert.deepEqual(weekItems([logged()], [recording]).map((item) => item.title), ["Pull"]);
});

test("yes makes the watch the source and drops their own numbers; no only remembers the answer", async () => {
  const seen: string[] = [];
  const db = { query: async (sql: string, values: unknown[]) => {
    assert.equal(Math.max(...[...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]))), values.length);
    seen.push(sql);
    return { rowCount: 1 };
  } };
  assert.ok(await answerSameWorkout(db as never, "Demo", "s", "a", true));
  assert.ok(await answerSameWorkout(db as never, "Demo", "s", "a", false));
  assert.match(seen[0], /'linked', health_record_key = \$3, linked_by = 'user', duration_min = null, tuned_estimate = null/);
  assert.doesNotMatch(seen[1], /match_status = 'linked'|tuned_estimate/);
});
