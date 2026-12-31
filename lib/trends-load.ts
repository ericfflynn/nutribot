// Loads each Trends metric day by day and rolls it up for every range.
import type { Pool } from "pg";
import { listSickDates } from "./body-state/load";
import { addDays } from "./dates";
import { gramsFromPercentGoals, restingKcalPerMinute, withWorkoutCalories, workoutCalories } from "./goals";
import { listHealthDays, listHealthWorkouts, listWeighIns } from "./health/queries";
import { dayStrain, recoveryScore, sleepScoresFor, strainWorkoutsByDay } from "./health/scores";
import { listZoneEstimates } from "./health/zone-estimate";
import { zoneGoalsOf, zoneMinutes, type ZoneMinutes } from "./health/zones";
import { getUserGoals, listGoalChanges, listProteinByDay } from "./supabase";
import { TREND_DAYS, TREND_METRICS, TREND_RANGES, trendOf, zoneWeeksOf, type MetricTrends, type TrendKey, type ZoneWeeks } from "./trends";

// Recovery is scored against the 30 days before each day.
const BASELINE_DAYS = 31;

export async function loadTrends(db: Pool, userName: string, today: string): Promise<{ metrics: MetricTrends[]; zones: ZoneWeeks[] }> {
  const start = addDays(today, -TREND_DAYS);
  // The day before the first: its strain raises that night's sleep need.
  const before = addDays(start, -1);
  const [healthDays, workouts, estimates, sickDates, weighIns, protein, goals, goalChanges] = await Promise.all([
    listHealthDays(userName, addDays(start, -BASELINE_DAYS), today),
    listHealthWorkouts(userName, before, today),
    listZoneEstimates(db, userName, before, today),
    listSickDates(db, userName, before, today),
    listWeighIns(userName, start, today),
    listProteinByDay(userName, start, today),
    getUserGoals(userName),
    listGoalChanges(userName, today)
  ]);

  const healthByDay = new Map(healthDays.map((day) => [day.day, day]));
  const workoutsByDay = strainWorkoutsByDay(workouts, estimates);
  const scored = healthDays.filter((day) => day.day >= start);
  const sleep = sleepScoresFor(healthDays, scored.map((day) => day.day), workoutsByDay, sickDates);
  const recovery = new Map<string, number>();
  healthDays.forEach((day, index) => {
    if (day.day < start || day.hrvMs == null || day.restingHr == null) return;
    const score = recoveryScore(healthDays.slice(0, index + 1), (night) => sleep.get(night)?.score ?? null);
    if (score) recovery.set(day.day, score.score);
  });
  const weight = new Map(weighIns.map((item) => [item.day, item.pounds]));
  // Each day's protein goal, as Today shows it: the goals in effect that day,
  // raised by what its watch workouts burned. Only days with meals count, so
  // the goal and the protein average over the same days.
  const goalsOn = (day: string) => goalChanges.findLast((change) => change.from <= day)?.goals ?? goalChanges[0]?.goals ?? goals;
  const proteinGoalOn = (day: string) => {
    if (!protein.has(day)) return null;
    const burned = workoutCalories((workoutsByDay.get(day) ?? []).filter((workout) => !workout.estimate), restingKcalPerMinute(healthDays, day));
    return gramsFromPercentGoals(withWorkoutCalories(goalsOn(day), burned)).protein_g;
  };
  const zonesByDay = new Map<string, ZoneMinutes>();
  for (const [day, list] of workoutsByDay) zonesByDay.set(day, zoneMinutes(list.filter((workout) => !workout.ignored)));
  const valueOn: Record<TrendKey, (day: string) => number | null> = {
    protein: (day) => protein.get(day) ?? null,
    sleep: (day) => sleep.get(day)?.score ?? null,
    recovery: (day) => recovery.get(day) ?? null,
    strain: (day) => dayStrain(healthByDay.get(day), workoutsByDay.get(day)),
    hrv: (day) => healthByDay.get(day)?.hrvMs ?? null,
    rhr: (day) => healthByDay.get(day)?.restingHr ?? null,
    weight: (day) => weight.get(day) ?? null
  };
  const metrics = TREND_METRICS.map((metric) => ({
    metric,
    ranges: Object.fromEntries(
      TREND_RANGES.map((range) => [
        range.key,
        { ...trendOf(metric, valueOn[metric.key], range, today), goals: metric.key === "protein" ? trendOf(metric, proteinGoalOn, range, today).points : null }
      ])
    ) as MetricTrends["ranges"]
  }));
  // A week with no workouts is a real zero, once the watch's history starts.
  const zones = zoneWeeksOf((zone, day) => zonesByDay.get(day)?.[zone] ?? 0, zoneGoalsOf(goals), healthDays[0]?.day ?? today, today);
  return { metrics, zones };
}
