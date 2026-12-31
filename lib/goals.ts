// Daily targets: calories with a macro split, water, and limits for caffeine
// and added sugar. Stored in user_macro_goals, one row per user; every change is kept, dated,
// in user_goal_history.
export type Goals = {
  calories: number;
  proteinPct: number;
  carbsPct: number;
  fatPct: number;
  waterOz: number;
  caffeineLimitMg: number; // the most that's OK in a day
  caffeineCutoff: string; // local "HH:MM": caffeine after it is late, for sleep
  addedSugarLimitG: number;
  // Weekly heart-rate zone goals, workout minutes Monday to Sunday
  // (lib/health/zone-core.ts).
  zoneModerateMin: number;
  zoneVigorousMin: number;
  zonePeakMin: number;
};

// The most minutes a week a zone goal can be: 15 hours.
export const MAX_ZONE_GOAL = 900;

export const fallbackGoals: Goals = {
  calories: 2200,
  proteinPct: 30,
  carbsPct: 40,
  fatPct: 30,
  waterOz: 100,
  caffeineLimitMg: 200,
  caffeineCutoff: "14:00",
  addedSugarLimitG: 36,
  zoneModerateMin: 150,
  zoneVigorousMin: 75,
  zonePeakMin: 10
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

// Rounds the inputs and rescales the macro percents to sum to 100.
type ZoneGoalFields = "zoneModerateMin" | "zoneVigorousMin" | "zonePeakMin";

// Zone goals are optional here: the Goals panel on Today doesn't send them
// (saveUserGoals leaves them alone either way).
export function parseGoals(input: Omit<Goals, ZoneGoalFields> & Partial<Pick<Goals, ZoneGoalFields>>): Goals {
  const parsed = {
    calories: Math.max(1, Math.round(Number(input.calories))),
    proteinPct: Math.max(0, Math.round(Number(input.proteinPct))),
    carbsPct: Math.max(0, Math.round(Number(input.carbsPct))),
    fatPct: Math.max(0, Math.round(Number(input.fatPct))),
    waterOz: Math.max(1, Math.round(Number(input.waterOz)))
  };
  // Limits fall back one by one, so a bad caffeine entry keeps the macros.
  const limit = (value: number, fallback: number) => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Math.round(Number(value)) : fallback);
  const extras = {
    caffeineLimitMg: limit(input.caffeineLimitMg, fallbackGoals.caffeineLimitMg),
    caffeineCutoff: HHMM.test(String(input.caffeineCutoff ?? "")) ? input.caffeineCutoff : fallbackGoals.caffeineCutoff,
    addedSugarLimitG: limit(input.addedSugarLimitG, fallbackGoals.addedSugarLimitG),
    ...parseZoneGoals(input)
  };
  if (!Object.values(parsed).every(Number.isFinite)) {
    return { ...fallbackGoals, ...extras };
  }

  const total = parsed.proteinPct + parsed.carbsPct + parsed.fatPct;
  if (total <= 0) {
    return { ...fallbackGoals, ...extras, calories: parsed.calories, waterOz: parsed.waterOz };
  }
  const proteinPct = Math.round((parsed.proteinPct / total) * 100);
  const carbsPct = Math.round((parsed.carbsPct / total) * 100);
  return { ...parsed, ...extras, proteinPct, carbsPct, fatPct: Math.max(0, 100 - proteinPct - carbsPct) };
}

// Weekly zone goals: whole minutes, 0 to MAX_ZONE_GOAL; a bad value keeps the default.
export function parseZoneGoals(input: Partial<Record<ZoneGoalFields, unknown>>) {
  const minutes = (value: unknown, fallback: number) => {
    const number = Number(value);
    return value != null && value !== "" && Number.isFinite(number) && number >= 0 && number <= MAX_ZONE_GOAL ? Math.round(number) : fallback;
  };
  return {
    zoneModerateMin: minutes(input.zoneModerateMin, fallbackGoals.zoneModerateMin),
    zoneVigorousMin: minutes(input.zoneVigorousMin, fallbackGoals.zoneVigorousMin),
    zonePeakMin: minutes(input.zonePeakMin, fallbackGoals.zonePeakMin)
  };
}

export function gramsFromPercentGoals(goals: Goals) {
  return {
    protein_g: Math.round((goals.calories * (goals.proteinPct / 100)) / 4),
    carbs_g: Math.round((goals.calories * (goals.carbsPct / 100)) / 4),
    fat_g: Math.round((goals.calories * (goals.fatPct / 100)) / 9)
  };
}

// Workouts raise the day's calorie target by what they burned beyond resting:
// the watch's workout calories are total burn, so the minutes' resting burn
// comes off. The macro split stays the same, so gram targets grow with it.
// Ignored workouts (accidental recordings) don't count. Workouts without the
// watch come with estimated calories (lib/health/zone-estimate.ts).
const FALLBACK_RESTING_KCAL_PER_MIN = 1.25;
const RESTING_BASELINE_DAYS = 30;

// The median resting burn per minute ((total - active) / 1440) over full days
// before `date`, from Fitbit's daily totals.
export function restingKcalPerMinute(
  days: readonly { day: string; totalKcal: number | null; activeKcal: number | null }[],
  date: string
) {
  const rates = days
    .filter((day) => day.day < date && day.totalKcal != null && day.activeKcal != null && day.totalKcal > day.activeKcal)
    .slice(-RESTING_BASELINE_DAYS)
    .map((day) => (day.totalKcal! - day.activeKcal!) / 1440)
    .sort((a, b) => a - b);
  return rates.length ? rates[Math.floor(rates.length / 2)] : FALLBACK_RESTING_KCAL_PER_MIN;
}

export function workoutCalories(
  workouts: readonly { calories: number | null; activeMinutes: number | null; ignored: boolean }[],
  restingPerMinute: number
) {
  return Math.round(
    workouts
      .filter((workout) => !workout.ignored)
      .reduce((sum, workout) => sum + Math.max(0, (workout.calories ?? 0) - restingPerMinute * (workout.activeMinutes ?? 0)), 0)
  );
}

export function withWorkoutCalories(goals: Goals, extra: number): Goals {
  return { ...goals, calories: goals.calories + extra };
}

// A day's goals raised by its workouts: the one place Today, Trends, the body
// state and the chat get a day's target. `workouts` are that day's, estimated
// ones included (strainWorkoutsByDay); `days` reach back for the resting burn.
export function dayGoalsOf(
  goals: Goals,
  workouts: Parameters<typeof workoutCalories>[0],
  days: Parameters<typeof restingKcalPerMinute>[0],
  date: string
) {
  const fromWorkouts = workoutCalories(workouts, restingKcalPerMinute(days, date));
  return { goals: withWorkoutCalories(goals, fromWorkouts), fromWorkouts };
}
