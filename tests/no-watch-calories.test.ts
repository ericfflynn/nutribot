// Workouts done without the watch raise the calorie target like watch ones do.
import assert from "node:assert/strict";
import test from "node:test";
import { buildBodyState } from "../lib/body-state/build";
import type { BodySources } from "../lib/body-state/types";
import { fallbackGoals, workoutCalories } from "../lib/goals";
import type { HealthWorkout } from "../lib/health/queries";
import { withTuned } from "../lib/health/tuned";
import { estimateZones, estimatedWorkout, type WatchedWorkout } from "../lib/health/zone-estimate";
import { findWorkouts } from "../lib/workout-search";
import type { WorkoutSession } from "../lib/workouts";

const TODAY = "2026-12-30";
const lift = (minutes: number, calories: number | null, rpe = 6): WatchedWorkout => ({
  workoutType: "strength", rpe, minutes, calories, zones: { light: 10, moderate: 20, vigorous: 5, peak: 0 }
});
const history = [lift(60, 540), lift(40, 360), lift(50, 450), lift(30, 900, 9)];
const pull = { id: "a", day: TODAY, name: "Pull", rpe: 6 };
const estimated = (durationMin: number | null) => estimatedWorkout(pull, estimateZones({ workoutType: "strength", rpe: 6, durationMin }, history)!);

test("calories come from the same workouts as the zones, times the length", () => {
  assert.equal(estimated(30).calories, 270); // 9 a minute; the RPE 9 one is left out
  assert.equal(estimated(null).calories, 450); // the usual 50 minutes
  // A recording without calories doesn't pull the rate down; none at all is unknown, not zero.
  assert.equal(estimateZones({ workoutType: "strength", rpe: 6, durationMin: 10 }, [...history, lift(500, null)])!.calories, 90);
  assert.equal(estimateZones({ workoutType: "strength", rpe: 6, durationMin: 10 }, history.map((item) => ({ ...item, calories: null })))!.calories, null);
});

test("the owner's own strain and zones leave the calories alone, and resting burn comes off", () => {
  const own = withTuned(estimated(50), { strain: 18 });
  assert.equal(own.calories, 450);
  assert.equal(workoutCalories([own], 1.2), 390);
});

const meal = { entry_date: TODAY, calories: 1000, protein_g: 80, carbs_g: 100, fat_g: 30, items: [] } as unknown as BodySources["meals"][number];
const fuelOf = (overrides: Partial<BodySources>) =>
  buildBodyState(
    { health: [], healthWorkouts: [], sessions: [], fitbit: [], soreness: [], illness: [], ailments: [], journal: [], habits: [], habitLogs: [], meals: [meal], water: {}, goals: fallbackGoals, lastSync: null, ...overrides },
    TODAY
  ).physical.fuel.today!;

test("the body state's targets rise the same with or without the watch", () => {
  const plain = fuelOf({});
  const noWatch = fuelOf({ zoneEstimates: [estimated(50)] });
  const watched: HealthWorkout = { ...estimated(50), id: "w", estimate: undefined };
  assert.equal(plain.caloriesTarget, fallbackGoals.calories);
  assert.ok(noWatch.caloriesTarget > plain.caloriesTarget);
  assert.ok(noWatch.proteinTarget > plain.proteinTarget);
  assert.deepEqual(noWatch, fuelOf({ healthWorkouts: [watched] }));
});

test("the workout lookup gives a no-watch workout its estimated length", () => {
  const session = (id: string, durationMin: number | null) =>
    ({ id, date: TODAY, name: id, workoutType: "strength", muscleGroups: ["Lats"], muscleIntensity: {}, rpe: 6, durationMin, matchStatus: "untracked", healthRecordKey: null, notes: null }) as unknown as WorkoutSession;
  const { rows } = findWorkouts([], [session("b", 20), session("a", null)], [estimated(null)], { sort: "longest", limit: 5 });
  assert.deepEqual(rows.map((row) => row.session!.id), ["a", "b"]);
  assert.equal(rows[0].health?.activeMinutes, 50);
});
