// Zone minutes and calories for workouts done without the watch (Dec 13, 2026,
// feedback 1e7a6946; calories Dec 30, 2026): so the week's zones, the day's
// strain and its calorie target don't lag when the watch stays home.
// Estimated from the owner's own watch workouts, never from a formula: the
// same type at a similar effort gives minutes per zone, and calories, per
// minute of workout, times this workout's length (theirs, or their usual for that kind).
// Estimates are worked out when read, from the history up to their day, and are
// counted in the week's zones marked as estimated.
import type { Pool } from "pg";
import { addDays } from "../dates";
import { listFitbitWorkouts, sameWorkoutQuestions, type NoWatchSession, type WorkoutType } from "../workouts";
import type { HealthWorkout } from "./queries";
import { cleanTuned, withTuned } from "./tuned";
import { ZONES, type ZoneMinutes } from "./zone-core";

// Watch workouts this far back are the history.
const HISTORY_DAYS = 180;
// Fewer matches than this and the estimate widens: any effort, then any type.
const MIN_MATCHES = 3;

export type WatchedWorkout = { workoutType: WorkoutType; rpe: number | null; minutes: number; zones: ZoneMinutes; calories?: number | null };
// `calories` is total burn, resting included, like the watch's.
export type ZoneEstimate = { minutes: ZoneMinutes; duration: number; basis: string; calories?: number | null };

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

export function estimateZones(
  workout: { workoutType: WorkoutType; rpe: number | null; durationMin: number | null },
  history: readonly WatchedWorkout[]
): ZoneEstimate | null {
  const usable = history.filter((item) => item.minutes > 0);
  const near = (item: WatchedWorkout) => workout.rpe != null && item.rpe != null && Math.abs(item.rpe - workout.rpe) <= 1;
  const tiers: { items: WatchedWorkout[]; label: string }[] = [
    { items: usable.filter((item) => item.workoutType === workout.workoutType && near(item)), label: `${workout.workoutType} sessions at RPE ${workout.rpe! - 1}-${workout.rpe! + 1}` },
    { items: usable.filter((item) => item.workoutType === workout.workoutType), label: `${workout.workoutType} sessions` },
    { items: usable.filter(near), label: `workouts at RPE ${workout.rpe! - 1}-${workout.rpe! + 1}` }
  ];
  const tier = tiers.find((candidate) => candidate.items.length >= MIN_MATCHES);
  if (!tier) return null;
  const total = tier.items.reduce((sum, item) => sum + item.minutes, 0);
  const duration = workout.durationMin ?? median(tier.items.map((item) => item.minutes));
  const minutes = Object.fromEntries(
    ZONES.map((zone) => [zone.key, Math.round((tier.items.reduce((sum, item) => sum + item.zones[zone.key], 0) / total) * duration)])
  ) as ZoneMinutes;
  const burned = tier.items.filter((item) => item.calories != null);
  const burnedMinutes = burned.reduce((sum, item) => sum + item.minutes, 0);
  const calories = burnedMinutes ? Math.round((burned.reduce((sum, item) => sum + item.calories!, 0) / burnedMinutes) * duration) : null;
  const length = workout.durationMin ? `${duration} min as logged` : `${duration} min, your usual for them`;
  return { minutes, duration, calories, basis: `From your ${tier.items.length} ${tier.label} with the watch; ${length}.` };
}

// The owner's logged watch workouts with zone minutes, from 180 days before
// `from` through `to`.
async function watchedHistory(db: Pick<Pool, "query">, userName: string, from: string, to: string): Promise<(WatchedWorkout & { day: string })[]> {
  const { rows: history } = await db.query<{ day: string; workoutType: WorkoutType; rpe: number | null; minutes: number; calories: number | null; light: number; moderate: number; vigorous: number; peak: number }>(
    `
    select s.entry_date::text as day, s.workout_type as "workoutType", s.rpe::float8 as rpe, w.active_minutes::int as minutes, w.calories::float8 as calories,
      coalesce(w.hr_light_minutes, 0)::int as light, coalesce(w.hr_moderate_minutes, 0)::int as moderate,
      coalesce(w.hr_vigorous_minutes, 0)::int as vigorous, coalesce(w.hr_peak_minutes, 0)::int as peak
    from public.workout_sessions s
    join public.health_workouts w on w.user_name = s.user_name and w.id = s.health_record_key
    where s.user_name = $1 and s.match_status = 'linked' and s.entry_date >= $2::date and s.entry_date <= $3::date
      and w.active_minutes > 0 and w.hr_moderate_minutes is not null
    `,
    [userName, addDays(from, -HISTORY_DAYS), to]
  );
  return history.map((row) => ({
    day: row.day,
    workoutType: row.workoutType,
    rpe: row.rpe,
    minutes: row.minutes,
    calories: row.calories,
    zones: { light: row.light, moderate: row.moderate, vigorous: row.vigorous, peak: row.peak }
  }));
}

// One workout's estimate, for the chat to report while drafting it.
export async function estimateWorkoutZones(
  db: Pick<Pool, "query">,
  userName: string,
  workout: { date: string; workoutType: WorkoutType; rpe: number | null; durationMin: number | null }
): Promise<ZoneEstimate | null> {
  return estimateZones(workout, await watchedHistory(db, userName, workout.date, workout.date));
}

// An estimate shaped like a watch workout, so it scores strain, adds into
// the week's zones and raises the calorie target like one.
export function estimatedWorkout(session: { id: string; day: string; name: string; rpe: number | null }, estimate: ZoneEstimate): HealthWorkout {
  return {
    id: `estimated:${session.id}`,
    day: session.day,
    startedAt: `${session.day}T00:00`,
    name: session.name,
    activeMinutes: estimate.duration,
    calories: estimate.calories ?? null,
    avgHr: null,
    distanceMiles: null,
    steps: null,
    rpe: session.rpe,
    ignored: false,
    hrLightMinutes: estimate.minutes.light,
    hrModerateMinutes: estimate.minutes.moderate,
    hrVigorousMinutes: estimate.minutes.vigorous,
    hrPeakMinutes: estimate.minutes.peak,
    estimate: estimate.basis
  };
}

// Workouts logged without the watch between two dates, each with its
// estimate, shaped like watch workouts so they add into the week's zones.
// `estimate` holds how it was worked out; an `estimated` id prefix keeps them
// apart from the watch's. One the watch may have recorded after all is left
// out until the owner says which it is: its recording counts.
export async function listZoneEstimates(db: Pick<Pool, "query">, userName: string, from: string, to: string): Promise<HealthWorkout[]> {
  const { rows } = await db.query<NoWatchSession & { day: string; name: string; rpe: number | null; durationMin: number | null; tuned: unknown }>(
    `
    select id::text as id, entry_date::text as day, entry_date::text as date, match_status as "matchStatus", linked_by as "linkedBy", name, workout_type as "workoutType", rpe::float8 as rpe, duration_min as "durationMin",
      tuned_estimate as tuned, to_char(time_hint_start, 'HH24:MI') as "hintStart", to_char(time_hint_end, 'HH24:MI') as "hintEnd",
      to_char(created_at at time zone $4, 'YYYY-MM-DD"T"HH24:MI') as "loggedAt"
    from public.workout_sessions
    where user_name = $1 and match_status = 'untracked' and entry_date >= $2::date and entry_date <= $3::date
    order by entry_date desc, created_at desc
    `,
    [userName, from, to, process.env.APP_TIME_ZONE || "America/New_York"]
  );
  if (!rows.length) return [];
  const asked = sameWorkoutQuestions(rows, await listFitbitWorkouts(db, userName, rows.at(-1)!.day, rows[0].day));
  const untracked = rows.filter((session) => !asked.has(session.id));
  if (!untracked.length) return [];
  // Each from the watch workouts up to its own day, so every screen gets the
  // same estimate for it whatever dates it loads.
  const watched = await watchedHistory(db, userName, untracked.at(-1)!.day, untracked[0].day);
  return untracked.flatMap((session) => {
    const estimate = estimateZones(session, watched.filter((item) => item.day <= session.day && item.day >= addDays(session.day, -HISTORY_DAYS)));
    return estimate ? [withTuned(estimatedWorkout(session, estimate), cleanTuned(session.tuned))] : [];
  });
}
