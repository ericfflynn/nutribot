// Read-side queries for the health dashboard, over the health_daily and
// health_workouts views. Missing measurements come back as null, never zero.
import { getPool } from "../supabase";

export type HealthDay = {
  day: string;
  steps: number | null;
  distanceMiles: number | null;
  activeKcal: number | null;
  totalKcal: number | null;
  zoneMinutesFatBurn: number | null;
  zoneMinutesCardio: number | null;
  zoneMinutesPeak: number | null;
  restingHr: number | null;
  hrvMs: number | null;
  sleepMinutes: number | null;
  deepMinutes: number | null;
  remMinutes: number | null;
  lightMinutes: number | null;
  awakeMinutes: number | null;
  spo2Pct: number | null;
  breathsPerMin: number | null;
  vo2Max: number | null;
  sleepTempVsBaselineC: number | null;
  bedtime: string | null;
  wakeTime: string | null;
};

export type HealthWorkout = {
  id: string;
  day: string;
  startedAt: string;
  name: string;
  activeMinutes: number | null;
  calories: number | null;
  avgHr: number | null;
  distanceMiles: number | null;
  steps: number | null;
  // RPE of the logged session linked to it, if any.
  rpe: number | null;
  // Ignored by the owner: hidden from the timeline, still in day strain.
  ignored: boolean;
  hrLightMinutes: number | null;
  hrModerateMinutes: number | null;
  hrVigorousMinutes: number | null;
  hrPeakMinutes: number | null;
  // Set on a workout done without the watch whose zone minutes were
  // estimated (lib/health/zone-estimate.ts): how.
  estimate?: string;
  // The owner set some of its numbers (lib/health/tuned.ts); tunedStrain is
  // their strain for it, when they set one.
  tuned?: boolean;
  tunedStrain?: number;
};

export type HealthSyncRun = {
  status: "running" | "succeeded" | "failed";
  startedAt: string;
  failedTypes: string[];
};

function requirePool() {
  const db = getPool();
  if (!db) {
    throw new Error("DATABASE_URL is required for health data.");
  }
  return db;
}

export async function listHealthDays(userName: string, startDate: string, endDate: string): Promise<HealthDay[]> {
  const { rows } = await requirePool().query(
    `
    select
      day::text as "day",
      steps::int as "steps",
      distance_miles::float8 as "distanceMiles",
      active_kcal::float8 as "activeKcal",
      total_kcal::float8 as "totalKcal",
      zone_minutes_fat_burn::int as "zoneMinutesFatBurn",
      zone_minutes_cardio::int as "zoneMinutesCardio",
      zone_minutes_peak::int as "zoneMinutesPeak",
      resting_hr::int as "restingHr",
      hrv_ms::float8 as "hrvMs",
      sleep_minutes::int as "sleepMinutes",
      deep_minutes::int as "deepMinutes",
      rem_minutes::int as "remMinutes",
      light_minutes::int as "lightMinutes",
      awake_minutes::int as "awakeMinutes",
      spo2_pct::float8 as "spo2Pct",
      breaths_per_min::float8 as "breathsPerMin",
      vo2_max::float8 as "vo2Max",
      sleep_temp_vs_baseline_c::float8 as "sleepTempVsBaselineC",
      to_char(bedtime, 'YYYY-MM-DD"T"HH24:MI') as "bedtime",
      to_char(wake_time, 'YYYY-MM-DD"T"HH24:MI') as "wakeTime"
    from public.health_daily
    where user_name = $1 and day >= $2::date and day <= $3::date
    order by day
    `,
    [userName, startDate, endDate]
  );
  return rows;
}

export async function listHealthWorkouts(userName: string, startDate: string, endDate: string): Promise<HealthWorkout[]> {
  const { rows } = await requirePool().query(
    `
    select
      w.id as "id",
      w.day::text as "day",
      to_char(w.started_at, 'YYYY-MM-DD"T"HH24:MI') as "startedAt",
      coalesce(w.name, w.type) as "name",
      w.active_minutes::int as "activeMinutes",
      w.calories::int as "calories",
      w.avg_hr::int as "avgHr",
      w.distance_miles::float8 as "distanceMiles",
      w.steps::int as "steps",
      s.rpe::float8 as "rpe",
      exists (
        select 1 from public.workout_ignores i where i.user_name = w.user_name and i.health_record_key = w.id
      ) as "ignored",
      w.hr_light_minutes::int as "hrLightMinutes",
      w.hr_moderate_minutes::int as "hrModerateMinutes",
      w.hr_vigorous_minutes::int as "hrVigorousMinutes",
      w.hr_peak_minutes::int as "hrPeakMinutes"
    from public.health_workouts w
    left join public.workout_sessions s
      on s.user_name = w.user_name and s.health_record_key = w.id
    where w.user_name = $1 and w.day >= $2::date and w.day <= $3::date
    order by w.started_at desc
    `,
    [userName, startDate, endDate]
  );
  return rows;
}

// Weigh-ins (Nov 13, 2026): at most one a day, only on days the owner
// weighed in (the sync keeps one reading a day, keyed "weight:YYYY-MM-DD").
export type WeighIn = { day: string; pounds: number };

const GRAMS_PER_POUND = 453.59237;

export async function listWeighIns(userName: string, startDate: string, endDate: string): Promise<WeighIn[]> {
  const { rows } = await requirePool().query<{ day: string; grams: number }>(
    `
    select substr(record_key, 8) as day, (payload->'weight'->>'weightGrams')::float8 as grams
    from public.health_records
    where user_name = $1 and data_type = 'weight' and record_key like 'weight:%'
      and substr(record_key, 8)::date between $2::date and $3::date
    order by 1
    `,
    [userName, startDate, endDate]
  );
  return rows
    .filter((row) => Number.isFinite(row.grams))
    .map((row) => ({ day: row.day, pounds: Math.round((row.grams / GRAMS_PER_POUND) * 10) / 10 }));
}

export async function getLatestHealthSyncRun(userName: string): Promise<HealthSyncRun | null> {
  const { rows } = await requirePool().query(
    `
    select status as "status", started_at::text as "startedAt", failed_types as "failedTypes"
    from public.health_sync_runs
    where user_name = $1
    order by id desc
    limit 1
    `,
    [userName]
  );
  return rows[0] ?? null;
}
