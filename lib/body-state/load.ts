// Loads everything buildBodyState reads for a day, in one round of queries.
import type { Pool } from "pg";
import { listSoreness } from "../body-log";
import { addDays } from "../dates";
import { getLatestHealthSyncRun, listHealthDays, listHealthWorkouts } from "../health/queries";
import { listZoneEstimates } from "../health/zone-estimate";
import { listHabitLogs, listHabits } from "../habits";
import { illnessDates, listAilments } from "../ailments";
import { listIllnessDays } from "../illness";
import { listJournalEntries } from "../journal";
import { listMemories } from "../memories";
import { getUserGoals, getWaterOunces, listEntriesForDateRange } from "../supabase";
import { listFitbitWorkouts, listWorkoutSessions } from "../workouts";
import { buildBodyState } from "./build";
import type { BodySources, BodyState } from "./types";

export async function loadBodySources(db: Pool, userName: string, date: string): Promise<BodySources> {
  const yesterday = addDays(date, -1);
  const [health, healthWorkouts, sessions, fitbit, soreness, illness, ailments, journal, habits, habitLogs, meals, waterYesterday, waterToday, goals, lastSync, memories, zoneEstimates] =
    await Promise.all([
      listHealthDays(userName, addDays(date, -62), date),
      listHealthWorkouts(userName, addDays(date, -35), date),
      listWorkoutSessions(db, userName, addDays(date, -30), date),
      listFitbitWorkouts(db, userName, addDays(date, -35), date),
      listSoreness(db, userName, addDays(date, -14), date),
      listIllnessDays(db, userName, addDays(date, -60), date),
      listAilments(db, userName, addDays(date, -60), date),
      listJournalEntries(db, userName, addDays(date, -7), date),
      listHabits(db, userName),
      listHabitLogs(db, userName, addDays(date, -10), date),
      listEntriesForDateRange(userName, addDays(date, -7), date),
      getWaterOunces(userName, yesterday, db),
      getWaterOunces(userName, date, db),
      getUserGoals(userName, db, date),
      getLatestHealthSyncRun(userName),
      // Situations for the body state (docs/memory.md); forgotten ones were wrong.
      listMemories(db, userName, ["active", "resolved"]),
      listZoneEstimates(db, userName, addDays(date, -35), date)
    ]);
  return {
    health,
    healthWorkouts,
    zoneEstimates,
    sessions,
    fitbit,
    soreness,
    illness,
    ailments,
    journal,
    habits,
    habitLogs,
    meals,
    water: { [yesterday]: waterYesterday, [date]: waterToday },
    goals,
    lastSync,
    memories
  };
}

export async function getBodyState(
  db: Pool,
  userName: string,
  date: string,
  trigger: BodyState["meta"]["trigger"] = "live"
): Promise<BodyState> {
  return buildBodyState(await loadBodySources(db, userName, date), date, { trigger });
}

// Sick dates in a range, the way the body state counts them: every day an
// illness covered. Sleep need rises on these.
export async function listSickDates(db: Pool, userName: string, startDate: string, endDate: string): Promise<Set<string>> {
  const ailments = await listAilments(db, userName, startDate, endDate);
  return new Set([...illnessDates(ailments, endDate)].filter((day) => day >= startDate));
}
