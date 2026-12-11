// The week behind, for Monday's recap in the morning call (feedback 8db4a3cc,
// Dec 5, 2026). Code gathers the week's totals; <last_7_days> already has a
// line a day. Claude writes the recap; when it can't, codeRecap does.
import type { Pool } from "pg";
import { addDays } from "../dates";
import { listJournalEntries } from "../journal";
import { listWeighIns, type WeighIn } from "../health/queries";
import { ZONES, zoneGoalsOf, zoneMinutes } from "../health/zones";
import { TRACKED_MUSCLES, WEEKLY_TARGET_POINTS, loadOf, weekStartOf } from "../workouts";
import type { BodySources } from "./types";

const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });

// Mondays get a recap of the week that just ended.
export const isRecapDay = (date: string) => weekday.format(new Date(`${date}T00:00:00Z`)) === "Mon";

// The calendar week the recap covers: the one yesterday was in, through
// yesterday (all of last week on a Monday).
export function recapRange(date: string) {
  const to = addDays(date, -1);
  return { from: weekStartOf(to), to };
}

export type LastWeek = {
  from: string;
  to: string;
  workouts: string[];
  musclePoints: { muscle: string; points: number; target: number }[];
  zones: { zone: string; minutes: number; goal: number | null }[];
  weight: { first: WeighIn; last: WeighIn; weekBefore: WeighIn | null } | null;
  journal: string[];
};

// Last week's totals, for Claude's recap and the code's when Claude fails.
export async function lastWeekOf(
  db: Pool,
  userName: string,
  date: string,
  sources: Pick<BodySources, "sessions" | "healthWorkouts" | "fitbit" | "goals">
): Promise<LastWeek> {
  const { from, to } = recapRange(date);
  const [weighIns, journal] = await Promise.all([
    listWeighIns(userName, addDays(from, -14), to).catch(() => []),
    listJournalEntries(db, userName, from, to)
  ]);
  const sessions = sources.sessions.filter((session) => session.date >= from && session.date <= to);
  const ignored = new Set(sources.fitbit.filter((workout) => workout.ignored).map((workout) => workout.id));
  const minutes = zoneMinutes(sources.healthWorkouts.filter((workout) => workout.day >= from && workout.day <= to && !ignored.has(workout.id)));
  const goals = zoneGoalsOf(sources.goals);
  const inWeek = weighIns.filter((item) => item.day >= from);
  const before = weighIns.filter((item) => item.day < from).at(-1) ?? null;
  return {
    from,
    to,
    workouts: sessions.map((session) => `${weekday.format(new Date(`${session.date}T00:00:00Z`))} ${session.name}`),
    musclePoints: TRACKED_MUSCLES.map((muscle) => ({ muscle, points: loadOf(sources.sessions, muscle, to).points, target: WEEKLY_TARGET_POINTS })),
    zones: ZONES.filter((zone) => goals[zone.key] != null).map((zone) => ({ zone: zone.key, minutes: minutes[zone.key], goal: goals[zone.key] })),
    weight: inWeek.length ? { first: inWeek[0], last: inWeek.at(-1)!, weekBefore: before } : null,
    journal: journal.map((entry) => `${entry.date} ${entry.kind}: ${entry.body.length > 240 ? `${entry.body.slice(0, 240)}…` : entry.body}`)
  };
}

export const describeLastWeek = (week: LastWeek) => `<last_week>\n${JSON.stringify(week)}\n</last_week>`;

const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : (items[0] ?? ""));

// The recap the code writes when Claude can't (feedback 5a76a151, Dec 7,
// 2026: Monday's recap must always show). Plain totals: workouts, muscles at
// the target and those left short, zone minutes against goal, the weight trend.
export function codeRecap(week: LastWeek): string {
  const sessions = week.workouts.length;
  const reached = week.musclePoints.filter((item) => item.points >= item.target).map((item) => item.muscle);
  const missed = week.musclePoints.filter((item) => item.points === 0).map((item) => item.muscle);
  const lines = [
    sessions ? `${sessions} logged session${sessions === 1 ? "" : "s"} last week.` : "No logged sessions last week.",
    reached.length ? `${list(reached)} reached ${WEEKLY_TARGET_POINTS} points.` : `No muscle reached ${WEEKLY_TARGET_POINTS} points.`,
    missed.length ? `${list(missed)} got nothing.` : null,
    week.zones.length
      ? `Cardio: ${week.zones.map((zone) => `${zone.zone} ${zone.minutes} of ${zone.goal} min`).join(", ")}.`
      : null,
    week.weight
      ? week.weight.weekBefore
        ? `Weight ${week.weight.last.pounds} lb, from ${week.weight.weekBefore.pounds} the week before.`
        : `Weight ${week.weight.last.pounds} lb.`
      : null
  ];
  return lines.filter(Boolean).join(" ");
}
