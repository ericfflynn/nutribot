// The chat's workout lookup (list_workouts): watch workouts with what they were
// logged as, and logged workouts without one, filtered and sorted in one go
// (Dec 30, 2026; it was 31 days a call, with no filters or zones). `health`
// holds the estimates too, so a workout without the watch has its numbers.
import type { HealthWorkout } from "./health/queries";
import { HIP_GROUP, groupOf, musclesOf, workoutTypeOf, type FitbitWorkout, type MuscleName, type WorkoutSession, type WorkoutType } from "./workouts";

export const WORKOUT_SORTS = ["newest", "longest", "farthest", "hardest"] as const;

export type WorkoutFilter = {
  unlabeledOnly?: boolean;
  workoutType?: WorkoutType;
  muscle?: MuscleName;
  sort?: (typeof WORKOUT_SORTS)[number];
  limit: number;
};

export type FoundWorkout = { day: string; workout: FitbitWorkout | null; session: WorkoutSession | null; health: HealthWorkout | null };

// A session trained a muscle when it lists it, its group, or (asked for a
// group) any of the group's muscles. Pilates trains the groin and hips
// whatever it lists, as in hitsOf.
function trained(session: WorkoutSession, muscle: MuscleName) {
  if (session.workoutType === "pilates" && groupOf(muscle) === HIP_GROUP) return true;
  return session.muscleGroups.some(
    (name) => name === muscle || name === groupOf(muscle) || groupOf(name) === muscle || (musclesOf(name) as readonly string[]).includes(muscle)
  );
}

export function findWorkouts(
  workouts: readonly FitbitWorkout[],
  sessions: readonly WorkoutSession[],
  health: readonly HealthWorkout[],
  filter: WorkoutFilter
): { rows: FoundWorkout[]; total: number } {
  const sessionById = new Map(sessions.map((session) => [session.id, session]));
  const healthById = new Map(health.map((workout) => [workout.id, workout]));
  const all: FoundWorkout[] = [
    ...workouts.map((workout) => ({
      day: workout.day,
      workout,
      session: workout.sessionId ? (sessionById.get(workout.sessionId) ?? null) : null,
      health: healthById.get(workout.id) ?? null
    })),
    ...sessions.filter((session) => session.matchStatus !== "linked").map((session) => ({ day: session.date, workout: null, session, health: healthById.get(`estimated:${session.id}`) ?? null }))
  ];
  const matching = all.filter((row) => {
    if (filter.unlabeledOnly && (!row.workout || row.workout.sessionId || row.workout.ignored)) return false;
    // Ignored recordings are accidents: listed by date, never a "longest".
    if (row.workout?.ignored && filter.sort && filter.sort !== "newest") return false;
    if (filter.workoutType && (row.session?.workoutType ?? workoutTypeOf(row.workout!.type)) !== filter.workoutType) return false;
    if (filter.muscle && !(row.session && trained(row.session, filter.muscle))) return false;
    return true;
  });
  const minutes = (row: FoundWorkout) => row.workout?.activeMinutes ?? row.session?.durationMin ?? row.health?.activeMinutes ?? 0;
  const newest = (a: FoundWorkout, b: FoundWorkout) =>
    b.day.localeCompare(a.day) || (b.workout?.startedAt ?? "").localeCompare(a.workout?.startedAt ?? "");
  const by: Record<(typeof WORKOUT_SORTS)[number], (a: FoundWorkout, b: FoundWorkout) => number> = {
    newest,
    longest: (a, b) => minutes(b) - minutes(a),
    farthest: (a, b) => (b.health?.distanceMiles ?? 0) - (a.health?.distanceMiles ?? 0),
    hardest: (a, b) => (b.session?.rpe ?? 0) - (a.session?.rpe ?? 0) || (b.workout?.avgHr ?? 0) - (a.workout?.avgHr ?? 0)
  };
  const rows = [...matching].sort((a, b) => by[filter.sort ?? "newest"](a, b) || newest(a, b));
  return { rows: rows.slice(0, filter.limit), total: rows.length };
}
