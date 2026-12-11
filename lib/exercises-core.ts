// Exercises, top sets and exercise goals (added Nov 28, 2026; docs/exercises.md).
// The exercise list is the source of truth for lifts and holds: the chat
// creates, changes, merges and deletes entries. Each lists its muscles by the
// body map's names (TRACKED_MUSCLES). Top sets are the notable sets the owner
// mentions; goals are targets for one exercise. Pure, so the client and tests
// can use it; storage and chat tools are in lib/exercises.ts.
import type { TrackedMuscle } from "./workouts";

// How an exercise is measured: weight × reps, bodyweight reps, or a timed hold.
export const EXERCISE_MEASURES = ["weight_reps", "reps", "hold"] as const;
export type ExerciseMeasure = (typeof EXERCISE_MEASURES)[number];
export const MEASURE_LABELS: Record<ExerciseMeasure, string> = { weight_reps: "weight × reps", reps: "bodyweight reps", hold: "timed hold" };

export type Exercise = {
  id: string;
  name: string; // "Back Squat"
  aliases: string[]; // other names they use ("squat"), and names merged into it
  measure: ExerciseMeasure;
  primary: TrackedMuscle[]; // main muscles, as on the body map
  secondary: TrackedMuscle[];
  notes: string | null;
  status: "active" | "archived";
  mergedInto: string | null; // the exercise it was merged into
};

export type ExerciseFields = Pick<Exercise, "name" | "aliases" | "measure" | "primary" | "secondary" | "notes">;

export type TopSet = {
  id: string;
  exerciseId: string;
  date: string; // local YYYY-MM-DD
  weightLb: number | null; // null for bodyweight work and unweighted holds
  reps: number | null; // per set; null for a hold
  sets: number; // sets done at this weight and reps (or holds of this length)
  seconds: number | null; // a hold's length per set
  note: string | null;
};

export type TopSetInput = Omit<TopSet, "id">;

// A goal's life (Dec 10, 2026): active until a top set meets it (reached),
// it's changed (replaced by a new goal) or given up (dropped). Closed goals
// are kept, so the lift page shows how goals moved with progress.
export const GOAL_STATUSES = ["active", "reached", "replaced", "dropped"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

// A target for one exercise: weight × reps, bodyweight reps, or a hold.
export type ExerciseGoal = {
  id: string;
  exerciseId: string;
  weightLb: number | null;
  reps: number | null;
  sets: number;
  seconds: number | null;
  status: GoalStatus;
  createdAt: string; // local date
  resolvedAt: string | null; // local date it was reached, replaced or dropped
};

export type ExerciseGoalInput = Omit<ExerciseGoal, "id" | "status" | "createdAt" | "resolvedAt">;

// The shape of a set or goal for its exercise's measure; null when it fits.
export function checkMeasure(measure: ExerciseMeasure, value: { weightLb: number | null; reps: number | null; seconds: number | null }) {
  if (measure === "hold") return value.seconds == null || value.reps != null ? "A hold has seconds and no reps." : null;
  if (value.reps == null || value.seconds != null) return "This exercise is counted in reps, not seconds.";
  if (measure === "weight_reps" && value.weightLb == null) return "This exercise is weight × reps: give weight_lb.";
  if (measure === "reps" && value.weightLb != null) return "This exercise is bodyweight reps: leave weight_lb null.";
  return null;
}

// Estimated one-rep max (Epley): weight × (1 + reps / 30). Rough above about
// 10 reps, so those don't count toward it.
const E1RM_MAX_REPS = 10;

export function estimatedMax(weightLb: number | null, reps: number | null) {
  if (weightLb == null || reps == null || reps < 1 || reps > E1RM_MAX_REPS) return null;
  return Math.round(reps === 1 ? weightLb : weightLb * (1 + reps / 30));
}

// What a new top set beats among earlier sets of its exercise: the most
// weight at that many reps (or more), the estimated max, the longest hold,
// the most reps. Empty when it beats nothing or there's nothing before it.
export function prsOf(entry: TopSetInput, history: readonly TopSetInput[]): string[] {
  const earlier = history.filter((item) => item.exerciseId === entry.exerciseId && item.date <= entry.date && item !== entry);
  if (!earlier.length) return [];
  const prs: string[] = [];
  if (entry.seconds != null) {
    const best = Math.max(0, ...earlier.filter((item) => item.seconds != null && item.sets >= entry.sets).map((item) => item.seconds!));
    if (entry.seconds > best) prs.push(entry.sets > 1 ? `longest hold for ${entry.sets} sets` : "longest hold");
    return prs;
  }
  if (entry.weightLb != null && entry.reps != null) {
    const atReps = earlier.filter((item) => item.weightLb != null && item.reps != null && item.reps >= entry.reps!);
    const bestAtReps = Math.max(0, ...atReps.map((item) => item.weightLb!));
    if (entry.weightLb > bestAtReps) prs.push(`most weight for ${entry.reps} rep${entry.reps === 1 ? "" : "s"}`);
    const max = estimatedMax(entry.weightLb, entry.reps);
    const bestMax = Math.max(0, ...earlier.map((item) => estimatedMax(item.weightLb, item.reps) ?? 0));
    if (max != null && bestMax > 0 && max > bestMax) prs.push(`estimated max ${max} lb`);
    return prs;
  }
  if (entry.reps != null) {
    const best = Math.max(0, ...earlier.filter((item) => item.reps != null).map((item) => item.reps!));
    if (entry.reps > best) prs.push("most reps");
  }
  return prs;
}

// "275 lb × 3", "3 × 30 s", "2 × 20 reps", for a set or a goal.
export function setLine(entry: { weightLb: number | null; reps: number | null; sets: number; seconds: number | null }) {
  const sets = entry.sets > 1 ? `${entry.sets} × ` : "";
  if (entry.seconds != null) return `${sets}${entry.seconds} s${entry.weightLb != null ? ` at ${entry.weightLb} lb` : ""}`;
  const reps = entry.reps ?? 0;
  return entry.weightLb != null ? `${sets}${entry.weightLb} lb × ${reps}` : `${sets}${reps} reps`;
}

export type GoalProgress = { reached: boolean; line: string };

// Where a goal stands against its exercise's top sets: reached once a logged
// set matches it, otherwise the closest so far.
export function goalProgress(goal: ExerciseGoalInput, history: readonly TopSetInput[]): GoalProgress {
  const logs = history.filter((item) => item.exerciseId === goal.exerciseId);
  if (goal.seconds != null) {
    const qualifying = logs.filter((item) => item.seconds != null && item.sets >= goal.sets);
    const best = [...qualifying].sort((a, b) => b.seconds! - a.seconds! || b.date.localeCompare(a.date))[0] ?? null;
    if (!best) return { reached: false, line: goal.sets > 1 ? `nothing logged at ${goal.sets} sets yet` : "nothing logged yet" };
    if (best.seconds! >= goal.seconds) return { reached: true, line: `reached: ${setLine(best)} on ${best.date}` };
    return { reached: false, line: `best ${setLine(best)} (${best.date}), ${goal.seconds - best.seconds!} s to go` };
  }
  if (goal.weightLb == null) {
    const qualifying = logs.filter((item) => item.reps != null && item.sets >= goal.sets);
    const best = [...qualifying].sort((a, b) => b.reps! - a.reps!)[0] ?? null;
    if (!best) return { reached: false, line: "nothing logged yet" };
    if (best.reps! >= (goal.reps ?? 0)) return { reached: true, line: `reached: ${setLine(best)} on ${best.date}` };
    return { reached: false, line: `best ${setLine(best)} (${best.date}), ${(goal.reps ?? 0) - best.reps!} reps to go` };
  }
  const sets = logs.filter((item) => item.weightLb != null && item.reps != null);
  const done = sets.find((item) => meetsGoal(goal, item));
  if (done) return { reached: true, line: `reached: ${setLine(done)} on ${done.date}` };
  const goalMax = estimatedMax(goal.weightLb, goal.reps);
  const best = [...sets].sort((a, b) => (estimatedMax(b.weightLb, b.reps) ?? 0) - (estimatedMax(a.weightLb, a.reps) ?? 0))[0] ?? null;
  if (!best) return { reached: false, line: "nothing logged yet" };
  const bestMax = estimatedMax(best.weightLb, best.reps);
  const share = goalMax && bestMax ? Math.round((bestMax / goalMax) * 100) : null;
  const how =
    share == null ? "" : share >= 100 ? `, estimated max ${bestMax} lb: within reach` : `, ${share}% of the way by estimated max`;
  return { reached: false, line: `best ${setLine(best)} (${best.date})${how}` };
}

// maxLb: the heaviest weight lifted, for weighted work; null otherwise.
export type ExerciseBest = { line: string; date: string; maxLb: number | null; estimatedMax: number | null };

// An exercise's best set so far. Weighted work: the heaviest set (its max,
// more reps breaking a tie), with the highest estimated max across every set
// beside it; the owner, Dec 9, 2026, missed a 295 single shown as 275 × 3
// because that set's estimate was higher. Otherwise the longest hold, the most reps.
export function bestOf(history: readonly TopSetInput[]): ExerciseBest | null {
  if (!history.length) return null;
  const weighted = history.filter((item) => item.weightLb != null && item.seconds == null);
  if (weighted.length) {
    const heaviest = [...weighted].sort((a, b) => b.weightLb! - a.weightLb! || (b.reps ?? 0) - (a.reps ?? 0) || a.date.localeCompare(b.date))[0];
    const estimates = weighted.map((item) => estimatedMax(item.weightLb, item.reps)).filter((value): value is number => value != null);
    return { line: setLine(heaviest), date: heaviest.date, maxLb: heaviest.weightLb, estimatedMax: estimates.length ? Math.max(...estimates) : null };
  }
  const score = (item: TopSetInput) => item.seconds ?? item.reps ?? 0;
  const best = [...history].sort((a, b) => score(b) - score(a) || a.date.localeCompare(b.date))[0];
  return { line: setLine(best), date: best.date, maxLb: null, estimatedMax: null };
}

// Whether a set meets a goal: at least the goal's weight, reps (or seconds)
// and sets. An estimated max never counts; only a set actually done.
export function meetsGoal(goal: Omit<ExerciseGoalInput, "exerciseId">, set: Omit<TopSetInput, "exerciseId" | "date" | "note">) {
  if (set.sets < goal.sets) return false;
  if (goal.weightLb != null && (set.weightLb == null || set.weightLb < goal.weightLb)) return false;
  if (goal.seconds != null) return set.seconds != null && set.seconds >= goal.seconds;
  return set.reps != null && set.reps >= (goal.reps ?? 1);
}

// The one number a set or goal is compared by on the lift page: the
// estimated max for weighted work (null past 10 reps), seconds for a hold,
// reps for bodyweight work.
export function scoreOf(item: { weightLb: number | null; reps: number | null; seconds: number | null }): number | null {
  if (item.seconds != null) return item.seconds;
  if (item.weightLb != null) return estimatedMax(item.weightLb, item.reps);
  return item.reps;
}

// Each day's best top set by score, oldest first: the lift page's chart.
export function sessionScores<T extends TopSetInput>(history: readonly T[]): { date: string; value: number; set: T }[] {
  const byDate = new Map<string, { date: string; value: number; set: T }>();
  for (const item of history) {
    const value = scoreOf(item);
    if (value == null) continue;
    const current = byDate.get(item.date);
    if (!current || value > current.value) byDate.set(item.date, { date: item.date, value, set: item });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// The set with the best score so far (ties go to the earlier one).
export function bestScored<T extends TopSetInput>(history: readonly T[]): { value: number; set: T } | null {
  let best: { value: number; set: T } | null = null;
  for (const item of history) {
    const value = scoreOf(item);
    if (value == null) continue;
    if (!best || value > best.value || (value === best.value && item.date < best.set.date)) best = { value, set: item };
  }
  return best;
}
