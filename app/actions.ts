"use server";

import { cleanTuned, type TunedEstimate } from "@/lib/health/tuned";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { undoMemoryNote } from "@/lib/memories";
import { after } from "next/server";
import { clearSession, createSession, getSessionUser } from "@/lib/auth";
import { addDays, isValidLocalDate, todayLocalDate } from "@/lib/dates";
import { refreshBodyStates } from "@/lib/body-state/store";
import { MAX_ZONE_GOAL, parseGoals } from "@/lib/goals";
import { parseMacroObject } from "@/lib/macros";
import type { Draft } from "@/lib/brain";
import type { JournalDraft } from "@/lib/brain-checkin";
import type { PoolClient } from "pg";
import { newConversation, withDraft } from "@/lib/chat";
import {
  HABIT_DIRECTIONS,
  HABIT_MEASURES,
  HabitError,
  bandsProblem,
  deleteHabitLog,
  listHabits,
  saveHabit,
  saveHabitLogs,
  deleteHabitLogs,
  listHabitLogs,
  updateHabitLog
} from "@/lib/habits";
import { deleteJournalEntry, listJournalTags, overwriteJournalEntry, saveJournalEntry, updateJournalEntry } from "@/lib/journal";
import { normalizeTags } from "@/lib/journal-tags";
import { saveFeedback } from "@/lib/feedback";
import { getProfileVersion, saveProfileSection } from "@/lib/profile";
import { PROFILE_SECTIONS, SECTION_INFO, wordCount } from "@/lib/profile-core";
import {
  checkMeasure,
  exerciseShape,
  listExerciseGoals,
  listExercises,
  listTopSets,
  prsOf,
  saveExerciseDraft,
  saveExerciseGoal,
  saveExerciseGoalDraft,
  saveTopSet,
  saveTopSetDraft,
  setLine
} from "@/lib/exercises";
import { saveAilmentDraft, saveAilmentReports, saveFeelingFine } from "@/lib/ailments";
import {
  deletePushSubscription,
  deleteReminder,
  dismissReminders,
  savePushSubscription,
  saveReminder,
  setHabitReminder,
  snoozeReminders,
  type PushSubscriptionInput
} from "@/lib/reminders";
import { REMINDER_KINDS } from "@/lib/reminder-rules";
import { z } from "zod";
import { mergeWorkouts, separateWorkout } from "@/lib/health/dedupe";
import { deleteBodyReport, saveSoreness } from "@/lib/body-log";
import {
  INTENSITIES,
  MUSCLE_NAMES,
  SORENESS_LEVELS,
  TRACKED_MUSCLES,
  WORKOUT_TYPES,
  TAG_KINDS,
  WORKOUT_TYPE_LABELS,
  answerSameWorkout,
  deleteWorkoutSession,
  listWorkoutSessions,
  sameWorkoutQuestions,
  groupsOf,
  normalizeMuscles,
  listFitbitWorkouts,
  overwriteWorkoutSession,
  saveWorkoutSession,
  setWorkoutIgnored,
  updateWorkoutSession,
  type WorkoutType
} from "@/lib/workouts";
import {
  addWaterEntry,
  removeLastWaterEntry,
  deleteMacroEntry,
  getMacroEntry,
  getPool,
  saveMacroEntry,
  saveUserGoals,
  saveZoneGoals,
  updateMacroEntry,
  type StoredMacros
} from "@/lib/supabase";

// Rebuilds the stored body state from `from` through today once the response
// is sent: a late entry changes its day and the days after it
// (docs/body-state.md, Storage). Null means the last 7 days, for edits whose
// date isn't at hand. Failures only log; the next sync rebuilds again.
function refreshBodyLater(userName: string, from: string | null, trigger: "report" | "checkin" = "report") {
  after(async () => {
    const db = getPool();
    if (!db) return;
    try {
      await refreshBodyStates(db, userName, from ?? addDays(todayLocalDate(), -7), trigger);
    } catch {
      console.error("body state refresh failed");
    }
  });
}

function getFormDate(formData: FormData) {
  const entryDate = String(formData.get("entryDate") || formData.get("redirectDate") || "").trim();
  return isValidLocalDate(entryDate) ? entryDate : todayLocalDate();
}

// Today for that day, with an optional error shown above the timeline.
function todayPath(entryDate: string, error?: string) {
  const params = new URLSearchParams({ date: entryDate });
  if (error) {
    params.set("error", error);
  }
  return `/?${params.toString()}`;
}

export async function loginAction(formData: FormData) {
  const name = String(formData.get("name") || "");
  const password = String(formData.get("password") || "");
  const result = await createSession(name, password);

  if (!result.ok) {
    redirect(`/?error=${encodeURIComponent(result.error || "Login failed.")}`);
  }

  redirect("/");
}

export async function logoutAction() {
  await clearSession();
  redirect("/");
}

export async function updateMacroEntryAction(formData: FormData) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/");
  }

  const id = String(formData.get("id") || "").trim();
  const rawText = String(formData.get("rawText") || "").trim();
  const redirectDate = getFormDate(formData);
  if (!id) {
    redirect(todayPath(redirectDate, "Meal entry is missing."));
  }
  if (!rawText) {
    redirect(todayPath(redirectDate, "Meal description is required."));
  }

  // Some browsers send seconds too ("08:30:00").
  const eatenAt = String(formData.get("eatenAt") || "").trim().slice(0, 5);
  if (eatenAt && !/^([01]\d|2[0-3]):[0-5]\d$/.test(eatenAt)) {
    redirect(todayPath(redirectDate, "Time eaten must be a valid time."));
  }

  let parsed: StoredMacros;
  try {
    parsed = parseMacroObject({
      calories: formData.get("calories"),
      protein_g: formData.get("protein_g"),
      carbs_g: formData.get("carbs_g"),
      fat_g: formData.get("fat_g"),
      items: [],
      confidence: 1,
      notes: String(formData.get("notes") || "").trim(),
      accuracy_suggestion: ""
    });
  } catch {
    redirect(todayPath(redirectDate, "Meal macros must be valid non-negative numbers."));
  }

  try {
    // The form edits totals only; keep the items when the totals didn't change.
    const db = getPool();
    const current = db ? await getMacroEntry(db, user.name, id) : null;
    if (
      current &&
      (["calories", "protein_g", "carbs_g", "fat_g"] as const).every((key) => Math.round(current[key]) === Math.round(parsed[key]))
    ) {
      parsed = {
        ...parsed,
        items: current.items.map((item) => ({
          ...item,
          caffeine_mg: item.caffeine_mg ?? 0,
          added_sugar_g: item.added_sugar_g ?? 0,
          assumption: item.assumption ?? ""
        }))
      };
    }
    // The form has no caffeine or sugar fields: keep the meal's (null on older meals).
    parsed = {
      ...parsed,
      caffeine_mg: current?.caffeine_mg ?? null,
      added_sugar_g: current?.added_sugar_g ?? null
    };
    await updateMacroEntry({
      id,
      userName: user.name,
      rawText,
      parsed,
      eatenAt: eatenAt || null
    });
  } catch (error) {
    redirect(todayPath(redirectDate, error instanceof Error ? error.message : "Meal update failed."));
  }

  refreshBodyLater(user.name, redirectDate);
  revalidatePath("/");
  redirect(todayPath(redirectDate));
}

export async function deleteMacroEntryAction(formData: FormData) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/");
  }

  const id = String(formData.get("id") || "").trim();
  const redirectDate = getFormDate(formData);
  if (!id) {
    redirect(todayPath(redirectDate, "Meal entry is missing."));
  }

  try {
    await deleteMacroEntry(id, user.name);
  } catch (error) {
    redirect(todayPath(redirectDate, error instanceof Error ? error.message : "Meal delete failed."));
  }

  refreshBodyLater(user.name, redirectDate);
  revalidatePath("/");
  redirect(todayPath(redirectDate));
}

export async function saveGoalsAction(formData: FormData) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/");
  }
  const redirectDate = getFormDate(formData);

  const goals = parseGoals({
    calories: Number(formData.get("calories")),
    proteinPct: Number(formData.get("proteinPct")),
    carbsPct: Number(formData.get("carbsPct")),
    fatPct: Number(formData.get("fatPct")),
    waterOz: Number(formData.get("waterOz")),
    caffeineLimitMg: Number(formData.get("caffeineLimitMg")),
    caffeineCutoff: String(formData.get("caffeineCutoff") ?? ""),
    addedSugarLimitG: Number(formData.get("addedSugarLimitG"))
  });

  await saveUserGoals(user.name, goals);
  revalidatePath("/");
  // The form lives on Profile since Dec 25, 2026.
  if (formData.get("returnTo") === "/profile") {
    revalidatePath("/profile");
    redirect("/profile");
  }
  redirect(todayPath(redirectDate));
}

// Training's zone card: the weekly heart-rate zone goals.
export async function saveZoneGoalsAction(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user) return { ok: false, error: "Log in again." };
  if (!db) return { ok: false, error: "DATABASE_URL is required." };
  const values = { zoneModerateMin: formData.get("moderate"), zoneVigorousMin: formData.get("vigorous"), zonePeakMin: formData.get("peak") };
  const valid = Object.values(values).every((value) => {
    const number = Number(value);
    return value !== null && value !== "" && Number.isFinite(number) && number >= 0 && number <= MAX_ZONE_GOAL;
  });
  if (!valid) return { ok: false, error: `Each goal is 0 to ${MAX_ZONE_GOAL} minutes a week.` };
  await saveZoneGoals(db, user.name, {
    zoneModerateMin: Number(values.zoneModerateMin),
    zoneVigorousMin: Number(values.zoneVigorousMin),
    zonePeakMin: Number(values.zonePeakMin)
  });
  revalidatePath("/training");
  revalidatePath("/");
  return { ok: true };
}

// The Profile page: the owner edits a section in their own words, or puts an
// earlier version back. Both keep a version, so either can be undone.
const profileEditShape = z.object({ section: z.enum(PROFILE_SECTIONS), body: z.string().trim().min(1, "Write something, or leave it as it was.") });

export async function saveProfileAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user) return { ok: false, error: "Log in again." };
  if (!db) return { ok: false, error: "DATABASE_URL is required." };
  const parsed = profileEditShape.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the text." };
  const { section, body } = parsed.data;
  const limit = SECTION_INFO[section].maxWords;
  if (wordCount(body) > limit) return { ok: false, error: `${SECTION_INFO[section].title} holds at most ${limit} words; this is ${wordCount(body)}.` };
  try {
    await saveProfileSection(db, user.name, { section, body, reason: "Edited by you", source: "page" });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't save it." };
  }
  revalidatePath("/profile");
  return { ok: true };
}

export async function restoreProfileAction(versionId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user) return { ok: false, error: "Log in again." };
  if (!db) return { ok: false, error: "DATABASE_URL is required." };
  const version = await getProfileVersion(db, user.name, versionId);
  if (!version) return { ok: false, error: "That version no longer exists." };
  await saveProfileSection(db, user.name, { section: version.section, body: version.body, reason: `Put back the version from ${version.createdAt.slice(0, 10)}`, source: "page" });
  revalidatePath("/profile");
  return { ok: true };
}

const WATER_AMOUNTS = new Set([8, 16, 24]);

// Quick-add buttons on Today. The day comes from the page so past days can be filled in.
export async function addWaterAction(formData: FormData) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/");
  }
  const ounces = Number(formData.get("oz"));
  if (!WATER_AMOUNTS.has(ounces)) {
    return;
  }
  const entryDate = getFormDate(formData);
  await addWaterEntry(user.name, entryDate > todayLocalDate() ? todayLocalDate() : entryDate, ounces);
  refreshBodyLater(user.name, entryDate > todayLocalDate() ? todayLocalDate() : entryDate);
  revalidatePath("/");
}

// "Undo" on Today's water row: removes that day's latest entry.
export async function undoWaterAction(formData: FormData) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/");
  }
  await removeLastWaterEntry(user.name, getFormDate(formData));
  refreshBodyLater(user.name, getFormDate(formData));
  revalidatePath("/");
}

// The earliest date a saved draft changes, for the body state rebuild. An
// edit can move a meal or journal entry, so the earlier of old and new.
function draftDate(draft: Draft): string | null {
  switch (draft.type) {
    case "meal":
      return draft.edits && draft.edits.date < draft.date ? draft.edits.date : draft.date;
    case "journal":
      return draft.edits && draft.edits.date < draft.date ? draft.edits.date : draft.date;
    case "illness":
      return draft.start_date;
    case "ailment":
      return [draft.ailment.started_on, ...draft.days.map((day) => day.date)].sort()[0];
    case "workout":
      return draft.edits && draft.edits.date < draft.date ? draft.edits.date : draft.date;
    case "habits":
    case "ignore":
      return draft.date;
    case "habit":
      return null;
    default:
      return todayLocalDate();
  }
}

// A journal card's ailment lines and its "fine today" answer.
async function saveJournalExtras(client: PoolClient, userName: string, draft: JournalDraft, entryId: string) {
  if (draft.ailments?.length) {
    await saveAilmentReports(client, userName, draft.date, entryId, draft.ailments);
    revalidatePath("/training");
  }
  if (draft.fine_today) await saveFeelingFine(client, userName, draft.date);
}

export type DraftActionResult = { ok: true; draft: Draft } | { ok: false; error: string };

// Saves a chat draft from the server's stored copy, never from client data.
// For workouts, fitbitWorkoutId overrides the match: an id picks that watch
// workout, null saves it unlinked (pending), undefined keeps the suggestion.
// tuned is the strain and zone minutes set on an untracked workout's card
// (null: the estimate); undefined keeps what the draft had.
export async function saveDraftAction(
  messageId: string,
  draftId: string,
  fitbitWorkoutId?: string | null,
  tuned?: TunedEstimate | null
): Promise<DraftActionResult> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user) return { ok: false, error: "Log in again." };
  if (!db) return { ok: false, error: "DATABASE_URL is required." };

  try {
    const draft = await withDraft(db, user.name, messageId, draftId, async (stored, client) => {
      let savedId: string;
      let saved: Draft;
      if (stored.type === "meal" && stored.edits) {
        await updateMacroEntry({
          id: stored.edits.id,
          userName: user.name,
          rawText: stored.raw_text,
          parsed: stored.estimate,
          mealType: stored.meal_type,
          entryDate: stored.date,
          eatenAt: stored.eaten_at,
          client
        });
        savedId = stored.edits.id;
        saved = { ...stored, saved_id: savedId };
      } else if (stored.type === "meal") {
        savedId = await saveMacroEntry({
          userName: user.name,
          entryDate: stored.date,
          rawText: stored.raw_text,
          parsed: stored.estimate,
          mealType: stored.meal_type,
          eatenAt: stored.eaten_at ?? null,
          client
        });
        saved = { ...stored, saved_id: savedId };
      } else if (stored.type === "journal" && stored.edits) {
        if (!(await overwriteJournalEntry(client, user.name, stored.edits.id, stored))) {
          throw new Error("That journal entry no longer exists.");
        }
        savedId = stored.edits.id;
        await saveJournalExtras(client, user.name, stored, savedId);
        saved = { ...stored, saved_id: savedId };
      } else if (stored.type === "journal") {
        savedId = await saveJournalEntry(client, user.name, stored);
        await saveJournalExtras(client, user.name, stored, savedId);
        saved = { ...stored, saved_id: savedId };
      } else if (stored.type === "habits") {
        // A correction removes the logs it replaces first.
        await deleteHabitLogs(client, user.name, (stored.replaces_logs ?? []).map((log) => log.id));
        const ids = await saveHabitLogs(client, user.name, stored.date, stored.logs);
        // Zeros already covered by a saved log are skipped, so this can be empty.
        savedId = ids.join(",") || "none";
        saved = { ...stored, saved_id: savedId };
      } else if (stored.type === "illness") {
        throw new Error("Sick days are ailments now: tell the chat again and save the new card.");
      } else if (stored.type === "ailment") {
        savedId = await saveAilmentDraft(client, user.name, stored);
        saved = { ...stored, saved_id: savedId };
        revalidatePath("/training");
      } else if (stored.type === "feedback") {
        savedId = await saveFeedback(client, user.name, stored, stored.feedback_id);
        saved = { ...stored, saved_id: savedId };
      } else if (stored.type === "zone_goals") {
        await saveZoneGoals(client, user.name, { zoneModerateMin: stored.moderate, zoneVigorousMin: stored.vigorous, zonePeakMin: stored.peak });
        savedId = "zone_goals";
        saved = { ...stored, saved_id: savedId };
        revalidatePath("/training");
      } else if (stored.type === "ignore") {
        await setWorkoutIgnored(client, user.name, stored.workout_id, stored.ignored);
        savedId = stored.workout_id;
        saved = { ...stored, saved_id: savedId };
        revalidatePath("/training");
      } else if (stored.type === "habit") {
        savedId = await saveHabit(client, user.name, stored.habit, stored.habit_id);
        saved = { ...stored, saved_id: savedId };
      } else if (stored.type === "exercise" || stored.type === "top_set" || stored.type === "exercise_goal") {
        savedId =
          stored.type === "exercise"
            ? await saveExerciseDraft(client, user.name, stored)
            : stored.type === "top_set"
              ? await saveTopSetDraft(client, user.name, stored)
              : await saveExerciseGoalDraft(client, user.name, stored);
        saved = { ...stored, saved_id: savedId };
        revalidatePath("/training");
      } else if (stored.type === "memory") {
        throw new Error("Memories save on their own.");
      } else if (stored.type === "profile") {
        savedId = await saveProfileSection(client, user.name, {
          section: stored.section,
          body: stored.after,
          reason: stored.reason,
          source: stored.source,
          before: stored.before
        });
        saved = { ...stored, saved_id: savedId };
      } else {
        let healthRecordKey = stored.untracked ? null : (stored.match.match?.id ?? null);
        let linkedBy = stored.linked_by;
        const tunedNow = !stored.untracked ? null : tuned === undefined ? (stored.tuned ?? null) : cleanTuned(tuned);
        if (fitbitWorkoutId !== undefined && !stored.untracked) {
          healthRecordKey = fitbitWorkoutId;
          linkedBy = fitbitWorkoutId ? "user" : null;
          if (fitbitWorkoutId) {
            const workouts = await listFitbitWorkouts(client, user.name, stored.date, stored.date);
            const chosen = workouts.find((w) => w.id === fitbitWorkoutId);
            if (!chosen || (chosen.sessionId && chosen.sessionId !== stored.edits?.id)) throw new Error("That watch workout isn't available.");
          }
        }
        const input = {
          date: stored.date,
          rawText: stored.raw_text,
          name: stored.name,
          workoutType: stored.workout_type,
          muscleGroups: stored.muscle_groups,
          muscleIntensity: stored.muscle_intensity ?? {},
          rpe: stored.rpe,
          durationMin: stored.duration_min,
          notes: stored.notes,
          countsAs: stored.counts_as ?? null,
          timeHint: stored.time_hint,
          untracked: stored.untracked,
          healthRecordKey,
          linkedBy,
          tuned: tunedNow
        };
        if (stored.edits) {
          if (!(await overwriteWorkoutSession(client, user.name, stored.edits.id, input))) throw new Error("That workout no longer exists.");
          savedId = stored.edits.id;
        } else {
          savedId = await saveWorkoutSession(client, user.name, input);
        }
        revalidatePath("/training");
        saved = { ...stored, linked_by: linkedBy, tuned: tunedNow, saved_id: savedId };
      }
      return { draft: saved, result: saved };
    });
    revalidatePath("/");
    refreshBodyLater(user.name, draftDate(draft), draft.type === "journal" ? "checkin" : "report");
    return { ok: true, draft };
  } catch (error) {
    // A unique-index violation means another session claimed that watch workout.
    const code = (error as { code?: string })?.code;
    const message =
      code === "23505"
        ? "That watch workout is already linked to another session."
        : error instanceof Error && !code
          ? error.message
          : "Couldn't save the draft.";
    return { ok: false, error: message };
  }
}

export async function discardDraftAction(messageId: string, draftId: string): Promise<DraftActionResult> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user) return { ok: false, error: "Log in again." };
  if (!db) return { ok: false, error: "DATABASE_URL is required." };

  try {
    const draft = await withDraft(db, user.name, messageId, draftId, async (stored) => {
      const discarded = { ...stored, discarded: true };
      return { draft: discarded, result: discarded };
    });
    return { ok: true, draft };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't discard the draft." };
  }
}

// Undo a reply's memory note: a new memory is forgotten, a change reverted.
export async function undoMemoryAction(messageId: string, noteId: string): Promise<DraftActionResult> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user) return { ok: false, error: "Log in again." };
  if (!db) return { ok: false, error: "DATABASE_URL is required." };

  try {
    const draft = await withDraft(db, user.name, messageId, noteId, async (stored, client) => {
      if (stored.type !== "memory") throw new Error("That isn't a memory.");
      await undoMemoryNote(client, user.name, stored);
      const undone = { ...stored, discarded: true };
      return { draft: undone, result: undone };
    });
    return { ok: true, draft };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't undo that." };
  }
}

// "New chat": later messages go to a fresh conversation, so Claude stops
// seeing the old one. The old conversation stays in the database.
export async function newChatAction(): Promise<{ ok: boolean }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false };
  await newConversation(db, user.name);
  return { ok: true };
}

const workoutEditSchema = z.object({
  name: z.string().trim().min(1).max(80),
  workoutType: z.enum(WORKOUT_TYPES),
  // Optional: "aerobics, nothing more" is a complete label.
  muscleGroups: z.array(z.enum(MUSCLE_NAMES)).transform(normalizeMuscles),
  muscleIntensity: z.partialRecord(z.enum(MUSCLE_NAMES), z.enum(INTENSITIES)),
  rpe: z.number().min(1).max(10).nullable(),
  // Split tags; empty or the defaults store null (cleanTags).
  countsAs: z.array(z.enum(TAG_KINDS)).nullable().optional()
});

type WorkoutEdit = {
  name: string;
  workoutType: string;
  muscleGroups: string[];
  muscleIntensity: Record<string, string>;
  rpe: number | null;
  countsAs?: string[] | null;
};

// Training page: fix a logged workout's label or effort.
export async function updateWorkoutSessionAction(
  id: string,
  changes: WorkoutEdit
): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };

  const parsed = workoutEditSchema.safeParse(changes);
  if (!parsed.success) return { ok: false, error: "Give it a name, a type and an RPE from 1 to 10." };
  const updated = await updateWorkoutSession(db, user.name, id, { ...parsed.data, countsAs: parsed.data.countsAs ?? null });
  if (!updated) return { ok: false, error: "That workout no longer exists." };
  revalidatePath("/training");
  refreshBodyLater(user.name, null);
  return { ok: true };
}

const recordKey = z.string().min(1).max(300);

// "Chest + Triceps" from the picked muscles' groups, or the type's name.
function sessionName(groups: string[], workoutType: WorkoutType) {
  return groups.slice(0, 3).join(" + ") || WORKOUT_TYPE_LABELS[workoutType];
}

// Training page: ignore a watch workout nothing is logged for (an accidental
// recording), or restore one.
export async function ignoreWorkoutAction(
  fitbitWorkoutId: string,
  date: string,
  ignored: boolean
): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  if (!recordKey.safeParse(fitbitWorkoutId).success || !isValidLocalDate(date)) return { ok: false, error: "Unknown workout." };
  const workouts = await listFitbitWorkouts(db, user.name, date, date);
  const workout = workouts.find((item) => item.id === fitbitWorkoutId);
  if (!workout) return { ok: false, error: "That watch workout no longer exists." };
  if (ignored && workout.sessionId) return { ok: false, error: "That workout is logged; delete the log first." };
  await setWorkoutIgnored(db, user.name, workout.id, ignored);
  revalidatePath("/");
  revalidatePath("/training");
  refreshBodyLater(user.name, null);
  return { ok: true };
}

// Training page: set a muscle's soreness today (0 fresh to 3 very sore) from
// the body map. It replaces that day's level for the muscle.
export async function logSorenessAction(muscle: string, level: number): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  if (!(TRACKED_MUSCLES as string[]).includes(muscle) || !SORENESS_LEVELS[level] || !Number.isInteger(level)) {
    return { ok: false, error: "Unknown muscle." };
  }
  await saveSoreness(db, user.name, todayLocalDate(), muscle, level);
  revalidatePath("/training");
  refreshBodyLater(user.name, todayLocalDate());
  return { ok: true };
}

export async function deleteSorenessAction(id: string): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Unknown report." };
  const deleted = await deleteBodyReport(db, user.name, id);
  revalidatePath("/training");
  refreshBodyLater(user.name, null);
  return deleted ? { ok: true } : { ok: false, error: "That report is already gone." };
}

// Training page: label a watch workout by picking muscles, without the chat.
export async function labelWorkoutAction(
  fitbitWorkoutId: string,
  date: string,
  input: Omit<WorkoutEdit, "name">
): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  const parsed = workoutEditSchema.omit({ name: true }).safeParse(input);
  if (!parsed.success || !recordKey.safeParse(fitbitWorkoutId).success || !isValidLocalDate(date)) {
    return { ok: false, error: "Pick a type, and an RPE from 1 to 10 if you set one." };
  }
  const workouts = await listFitbitWorkouts(db, user.name, date, date);
  const workout = workouts.find((item) => item.id === fitbitWorkoutId);
  if (!workout) return { ok: false, error: "That watch workout no longer exists." };
  if (workout.sessionId) return { ok: false, error: "That workout is already labeled." };
  await saveWorkoutSession(db, user.name, {
    date,
    rawText: "Labeled on the Training tab",
    name: sessionName(groupsOf(parsed.data.muscleGroups), parsed.data.workoutType),
    workoutType: parsed.data.workoutType,
    muscleGroups: parsed.data.muscleGroups,
    muscleIntensity: parsed.data.muscleIntensity,
    rpe: parsed.data.rpe,
    countsAs: parsed.data.countsAs ?? null,
    durationMin: null,
    notes: "",
    timeHint: null,
    untracked: false,
    healthRecordKey: workout.id,
    linkedBy: "user"
  });
  revalidatePath("/");
  revalidatePath("/training");
  refreshBodyLater(user.name, null);
  return { ok: true };
}

// Training page: "Same workout?", for one logged as no watch that a recording fits.
export async function sameWorkoutAction(sessionId: string, recordingId: string, same: boolean): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  if (!z.string().uuid().safeParse(sessionId).success || !recordKey.safeParse(recordingId).success) return { ok: false, error: "That workout isn't valid." };
  const day = await db.query<{ date: string }>("select entry_date::text as date from public.workout_sessions where id = $1 and user_name = $2", [sessionId, user.name]);
  const date = day.rows[0]?.date;
  // Still the one being asked about: not labeled, deleted or answered since.
  const asked = date
    ? sameWorkoutQuestions(await listWorkoutSessions(db, user.name, date, date), await listFitbitWorkouts(db, user.name, date, date)).get(sessionId)
    : null;
  if (asked?.id !== recordingId || !(await answerSameWorkout(db, user.name, sessionId, recordingId, same))) {
    return { ok: false, error: "That changed. Pull down to refresh." };
  }
  revalidatePath("/");
  revalidatePath("/training");
  refreshBodyLater(user.name, date);
  return { ok: true };
}

// Training page: two watch recordings of one workout become one.
export async function mergeWorkoutsAction(firstId: string, secondId: string): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  const ids = z.tuple([recordKey, recordKey]).safeParse([firstId, secondId]);
  if (!ids.success || firstId === secondId) return { ok: false, error: "Pick two different workouts." };
  const result = await mergeWorkouts(db, user.name, firstId, secondId);
  revalidatePath("/");
  revalidatePath("/training");
  refreshBodyLater(user.name, null);
  return result;
}

// Training page: undo a merge, auto or manual; the recordings stay apart on later syncs.
export async function separateWorkoutAction(id: string): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  if (!recordKey.safeParse(id).success) return { ok: false, error: "That workout isn't valid." };
  await separateWorkout(db, user.name, id);
  revalidatePath("/");
  revalidatePath("/training");
  refreshBodyLater(user.name, null);
  return { ok: true };
}

// Reminders: store or forget this phone's push subscription.
export async function savePushSubscriptionAction(subscription: PushSubscriptionInput): Promise<{ ok: boolean }> {
  const user = await getSessionUser();
  const db = getPool();
  const valid =
    typeof subscription?.endpoint === "string" &&
    subscription.endpoint.startsWith("https://") &&
    typeof subscription.keys?.p256dh === "string" &&
    typeof subscription.keys?.auth === "string";
  if (!user || !db || !valid) return { ok: false };
  await savePushSubscription(db, user.name, subscription);
  return { ok: true };
}

export async function deletePushSubscriptionAction(endpoint: string): Promise<{ ok: boolean }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false };
  await deletePushSubscription(db, user.name, endpoint);
  return { ok: true };
}

const habitLogSchema = z.object({
  habitId: z.string().uuid(),
  date: z.string().refine(isValidLocalDate),
  amount: z.number().min(0).max(24 * 60),
  details: z.string().trim().max(300).nullable(),
  startedAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
  endedAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable()
});

// Habits tab: log one use, or an explicit "none", without the chat.
export async function logHabitAction(input: z.input<typeof habitLogSchema>): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };

  const parsed = habitLogSchema.safeParse(input);
  if (!parsed.success || parsed.data.date > todayLocalDate()) return { ok: false, error: "That entry isn't valid." };
  const log = parsed.data;
  const habit = (await listHabits(db, user.name)).find((item) => item.id === log.habitId);
  if (!habit) return { ok: false, error: "That habit no longer exists." };
  if (habit.measure === "intensity" && (!Number.isInteger(log.amount) || log.amount > 3)) {
    return { ok: false, error: "Pick none, light, moderate or heavy." };
  }
  await saveHabitLogs(db, user.name, log.date, [{ ...log, details: log.details || null }]);
  revalidatePath("/");
  revalidatePath("/habits");
  refreshBodyLater(user.name, log.date);
  return { ok: true };
}

// Habits tab, Log today: one tap sets a habit's amount for the day,
// replacing what that day had; null clears the day. Details and times stay
// with the day's logger (tap its square) and the chat.
export async function setHabitDayAction(habitId: string, date: string, amount: number | null): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  if (!z.string().uuid().safeParse(habitId).success || !isValidLocalDate(date) || date > todayLocalDate()) {
    return { ok: false, error: "That entry isn't valid." };
  }
  if (amount != null && (!Number.isFinite(amount) || amount < 0 || amount > 24 * 60)) return { ok: false, error: "That amount isn't valid." };
  const habit = (await listHabits(db, user.name)).find((item) => item.id === habitId);
  if (!habit) return { ok: false, error: "That habit no longer exists." };
  if (habit.measure === "intensity" && amount != null && (!Number.isInteger(amount) || amount > 3)) {
    return { ok: false, error: "Pick none, light, moderate or heavy." };
  }
  const client = await db.connect();
  try {
    await client.query("begin");
    const existing = await listHabitLogs(client, user.name, date, date);
    await deleteHabitLogs(client, user.name, existing.filter((log) => log.habitId === habitId).map((log) => log.id));
    if (amount != null) await saveHabitLogs(client, user.name, date, [{ habitId, amount, details: null, startedAt: null, endedAt: null }]);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
  revalidatePath("/");
  revalidatePath("/habits");
  refreshBodyLater(user.name, date);
  return { ok: true };
}

const hhmmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const habitSchema = z
  .object({
    name: z.string().trim().min(1, "Give the habit a name.").max(40),
    description: z.string().trim().max(300).nullable(),
    measure: z.enum(HABIT_MEASURES),
    unit: z.string().trim().max(20).nullable(),
    direction: z.enum(HABIT_DIRECTIONS),
    scaleGuide: z.string().trim().max(600).nullable(),
    goal: z.number().min(0).max(24 * 60).nullable(),
    bands: z.object({ orange: z.number().min(0).max(24 * 60), red: z.number().min(0).max(24 * 60) }).nullable(),
    cutoff: hhmmSchema.nullable(),
    cutoffWeeknights: z.boolean(),
    days: z.array(z.number().int().min(0).max(6)).nullable(),
    active: z.boolean()
  })
  .refine((habit) => habit.measure !== "count" || Boolean(habit.unit), { message: "Counted habits need a unit, like drinks." })
  .refine((habit) => habit.measure !== "intensity" || habit.goal == null || (Number.isInteger(habit.goal) && habit.goal <= 3), {
    message: "An intensity goal is 0 to 3."
  })
  .refine((habit) => !habit.days || habit.days.length > 0, { message: "Pick at least one day." })
  .superRefine((habit, context) => {
    const problem = bandsProblem(habit);
    if (problem) context.addIssue({ code: "custom", message: problem });
  });

// Habits tab: change a habit's name, description, goal, days or cutoff, or
// archive it. Its logs stay attached, so history is kept.
export async function updateHabitAction(
  id: string,
  input: z.input<typeof habitSchema>,
  reminderHour?: number | null
): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "That habit isn't valid." };
  const parsed = habitSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the habit's fields." };
  const habit = parsed.data;
  try {
    await saveHabit(
      db,
      user.name,
      {
        ...habit,
        description: habit.description || null,
        unit: habit.measure === "count" ? habit.unit : null,
        scaleGuide: habit.measure === "intensity" ? habit.scaleGuide || null : null,
        cutoffWeeknights: Boolean(habit.cutoff) && habit.cutoffWeeknights
      },
      id
    );
    if (reminderHour !== undefined) {
      const hour = reminderHour == null ? null : z.number().int().min(0).max(23).parse(reminderHour);
      await setHabitReminder(db, user.name, id, hour);
    }
  } catch (error) {
    if (error instanceof HabitError) return { ok: false, error: error.message };
    throw error;
  }
  revalidatePath("/");
  revalidatePath("/habits");
  refreshBodyLater(user.name, null);
  return { ok: true };
}

const habitLogEditSchema = habitLogSchema.omit({ habitId: true });

// Habits tab: fix a logged entry in place: its amount, note, times or day.
export async function updateHabitLogAction(
  id: string,
  habitId: string,
  input: z.input<typeof habitLogEditSchema>
): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  const parsed = habitLogEditSchema.safeParse(input);
  if (!z.string().uuid().safeParse(id).success || !parsed.success || parsed.data.date > todayLocalDate()) {
    return { ok: false, error: "That entry isn't valid." };
  }
  const edit = parsed.data;
  const habit = (await listHabits(db, user.name, true)).find((item) => item.id === habitId);
  if (!habit) return { ok: false, error: "That habit no longer exists." };
  if (habit.measure === "intensity" && (!Number.isInteger(edit.amount) || edit.amount > 3)) {
    return { ok: false, error: "Pick none, light, moderate or heavy." };
  }
  try {
    await updateHabitLog(db, user.name, id, {
      ...edit,
      details: edit.amount > 0 ? edit.details || null : null,
      startedAt: edit.amount > 0 ? edit.startedAt : null,
      endedAt: edit.amount > 0 ? edit.endedAt : null
    });
  } catch (error) {
    if (error instanceof HabitError) return { ok: false, error: error.message };
    throw error;
  }
  revalidatePath("/");
  revalidatePath("/habits");
  refreshBodyLater(user.name, null);
  return { ok: true };
}

export async function deleteHabitLogAction(id: string): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  const deleted = await deleteHabitLog(db, user.name, id);
  revalidatePath("/");
  revalidatePath("/habits");
  refreshBodyLater(user.name, null);
  return deleted ? { ok: true } : { ok: false, error: "That entry no longer exists." };
}

// Today: remove a journal entry or one habit log.
export async function deleteCheckinAction(formData: FormData) {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) {
    redirect("/");
  }
  const id = String(formData.get("id") || "");
  const redirectDate = getFormDate(formData);
  const deleted =
    formData.get("kind") === "journal" ? await deleteJournalEntry(db, user.name, id) : await deleteHabitLog(db, user.name, id);
  refreshBodyLater(user.name, redirectDate);
  revalidatePath("/");
  redirect(todayPath(redirectDate, deleted ? undefined : "That entry no longer exists."));
}

// Training page: remove a logged workout. Its Fitbit workout becomes unlabeled again.
export async function deleteWorkoutSessionAction(id: string): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };

  const deleted = await deleteWorkoutSession(db, user.name, id);
  if (!deleted) return { ok: false, error: "That workout no longer exists." };
  revalidatePath("/training");
  refreshBodyLater(user.name, null);
  return { ok: true };
}

const reminderSchema = z
  .object({
    kind: z.enum(REMINDER_KINDS),
    habitId: z.string().uuid().nullable(),
    hour: z.number().int().min(0).max(23),
    days: z.array(z.number().int().min(0).max(6)).nullable(),
    message: z.string().trim().max(120).nullable(),
    enabled: z.boolean()
  })
  .refine((reminder) => (reminder.kind === "habit") === Boolean(reminder.habitId), { message: "Pick the habit to remind about." })
  .refine((reminder) => reminder.kind !== "custom" || Boolean(reminder.message), { message: "Write the reminder's message." })
  .refine((reminder) => !reminder.days || reminder.days.length > 0, { message: "Pick at least one day." });

// Habits tab: add or change a reminder.
export async function saveReminderAction(
  id: string | null,
  input: z.input<typeof reminderSchema>
): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  const parsed = reminderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the reminder." };
  if (id && !z.string().uuid().safeParse(id).success) return { ok: false, error: "That reminder isn't valid." };
  const reminder = parsed.data;
  const days = reminder.days && reminder.days.length < 7 ? [...new Set(reminder.days)].sort() : null;
  try {
    await saveReminder(db, user.name, { ...reminder, days, message: reminder.message || null }, id);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return { ok: false, error: "That habit already has a reminder." };
    if (error instanceof Error && error.message.startsWith("That reminder")) return { ok: false, error: error.message };
    throw error;
  }
  revalidatePath("/habits");
  return { ok: true };
}

export async function deleteReminderAction(id: string): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "That reminder isn't valid." };
  await deleteReminder(db, user.name, id);
  revalidatePath("/habits");
  return { ok: true };
}

const reminderIdsSchema = z.array(z.string().uuid()).min(1).max(20);

// Snooze from the Habits tab or the chat banner a reminder opens.
export async function snoozeRemindersAction(ids: string[], hours: number): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  const parsed = reminderIdsSchema.safeParse(ids);
  if (!parsed.success || ![1, 2, 3].includes(hours)) return { ok: false, error: "That snooze isn't valid." };
  await snoozeReminders(db, user.name, parsed.data, hours);
  revalidatePath("/habits");
  return { ok: true };
}

// Done for today: no more reminders from these until tomorrow.
export async function dismissRemindersAction(ids: string[]): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  const parsed = reminderIdsSchema.safeParse(ids);
  if (!parsed.success) return { ok: false, error: "That reminder isn't valid." };
  await dismissReminders(db, user.name, parsed.data, todayLocalDate());
  revalidatePath("/habits");
  return { ok: true };
}

const ratingSchema = z.number().int().min(1).max(5).nullable();
const journalEditSchema = z.object({
  ratings: z.object({ mood: ratingSchema, energy: ratingSchema, stress: ratingSchema, soreness: ratingSchema }),
  tags: z.array(z.string().max(60)).max(12)
});

// Habits tab: fix a saved entry's mood, stress and tags. Unset ratings stay null.
export async function updateJournalEntryAction(
  id: string,
  input: z.input<typeof journalEditSchema>
): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  const parsed = journalEditSchema.safeParse(input);
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return { ok: false, error: "That entry isn't valid." };
  const known = (await listJournalTags(db, user.name, todayLocalDate())).map((row) => row.tag);
  const updated = await updateJournalEntry(db, user.name, id, {
    ratings: parsed.data.ratings,
    tags: normalizeTags(parsed.data.tags, known)
  });
  if (!updated) return { ok: false, error: "That entry no longer exists." };
  revalidatePath("/");
  revalidatePath("/habits");
  refreshBodyLater(user.name, null);
  return { ok: true };
}

// ---------- Lifts (Training's lift page, Dec 10, 2026) ----------
// The same records the chat drafts, entered by hand: every kind of data has a
// manual way in, never the chat alone (the owner, Dec 10, 2026).

const liftAmounts = z.object({
  weightLb: z.number().positive().max(2000).nullable(),
  reps: z.number().int().min(1).max(100).nullable(),
  sets: z.number().int().min(1).max(20),
  seconds: z.number().int().min(1).max(3600).nullable()
});
const topSetInput = liftAmounts.extend({ date: z.string(), note: z.string().max(200).nullable() });
const uuid = z.string().uuid();

async function ownExercise(userName: string, exerciseId: string) {
  const db = getPool();
  if (!db || !uuid.safeParse(exerciseId).success) return null;
  const exercise = (await listExercises(db, userName)).find((item) => item.id === exerciseId);
  return exercise ? { db, exercise } : null;
}

function revalidateLift(exerciseId: string) {
  revalidatePath("/training");
  revalidatePath(`/training/lifts/${exerciseId}`);
}

// Logs or changes a top set. Returns the PRs it sets and the goals it reaches.
export async function saveTopSetAction(
  exerciseId: string,
  topSetId: string | null,
  input: z.infer<typeof topSetInput>
): Promise<{ ok: boolean; error?: string; prs?: string[]; reached?: string[] }> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Log in again." };
  const own = await ownExercise(user.name, exerciseId);
  if (!own) return { ok: false, error: "That lift no longer exists." };
  const parsed = topSetInput.safeParse(input);
  if (!parsed.success || !isValidLocalDate(parsed.data.date) || parsed.data.date > todayLocalDate()) {
    return { ok: false, error: "Check the date and numbers." };
  }
  if (topSetId && !uuid.safeParse(topSetId).success) return { ok: false, error: "That top set no longer exists." };
  const shape = checkMeasure(own.exercise.measure, parsed.data);
  if (shape) return { ok: false, error: shape };
  const set = { ...parsed.data, note: parsed.data.note?.trim() || null };
  const history = (await listTopSets(own.db, user.name, exerciseId)).filter((item) => item.id !== topSetId);
  const prs = prsOf({ ...set, exerciseId }, history);
  try {
    const { reached } = await saveTopSet(own.db, user.name, { exercise_id: exerciseId, new_exercise: null, set, edits: topSetId, remove: false });
    revalidateLift(exerciseId);
    return { ok: true, prs, reached: reached.map((goal) => setLine(goal)) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't save that." };
  }
}

export async function deleteTopSetAction(exerciseId: string, topSetId: string): Promise<{ ok: boolean; error?: string }> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Log in again." };
  const own = await ownExercise(user.name, exerciseId);
  if (!own || !uuid.safeParse(topSetId).success) return { ok: false, error: "That top set no longer exists." };
  try {
    await saveTopSet(own.db, user.name, {
      exercise_id: exerciseId,
      new_exercise: null,
      set: { date: todayLocalDate(), weightLb: null, reps: null, sets: 1, seconds: null, note: null },
      edits: topSetId,
      remove: true
    });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't delete that." };
  }
  revalidateLift(exerciseId);
  return { ok: true };
}

// Sets, changes (keeping the old one in the history) or drops a lift's goal.
export async function saveLiftGoalAction(
  exerciseId: string,
  goalId: string | null,
  input: z.infer<typeof liftAmounts> | "drop"
): Promise<{ ok: boolean; error?: string; reached?: boolean }> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Log in again." };
  const own = await ownExercise(user.name, exerciseId);
  if (!own) return { ok: false, error: "That lift no longer exists." };
  if (goalId) {
    const goals = await listExerciseGoals(own.db, user.name, true);
    if (!goals.some((goal) => goal.id === goalId && goal.exerciseId === exerciseId)) return { ok: false, error: "That goal no longer exists." };
  }
  if (input === "drop") {
    if (!goalId) return { ok: false, error: "No goal to drop." };
    await saveExerciseGoal(own.db, user.name, {
      exercise_id: exerciseId,
      new_exercise: null,
      goal_id: goalId,
      goal: { weightLb: null, reps: null, sets: 1, seconds: null },
      status: "dropped"
    });
    revalidateLift(exerciseId);
    return { ok: true };
  }
  const parsed = liftAmounts.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the numbers." };
  const shape = checkMeasure(own.exercise.measure, parsed.data);
  if (shape) return { ok: false, error: shape };
  try {
    const id = await saveExerciseGoal(own.db, user.name, { exercise_id: exerciseId, new_exercise: null, goal_id: goalId, goal: parsed.data, status: "active" });
    const saved = (await listExerciseGoals(own.db, user.name, true)).find((goal) => goal.id === id);
    revalidateLift(exerciseId);
    return { ok: true, reached: saved?.status === "reached" };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't save that." };
  }
}

// Adds a lift to the exercise list by hand (Training's Add lift form).
export async function createLiftAction(input: {
  name: string;
  measure: string;
  primary: string[];
  secondary: string[];
}): Promise<{ ok: boolean; error?: string; id?: string }> {
  const user = await getSessionUser();
  const db = getPool();
  if (!user || !db) return { ok: false, error: "Log in again." };
  const name = input.name.trim().replace(/\s+/g, " ");
  const parsed = exerciseShape.safeParse({
    name,
    aliases: [],
    measure: input.measure,
    primary: input.primary,
    secondary: input.secondary.filter((muscle) => !input.primary.includes(muscle)),
    notes: null
  });
  if (!parsed.success) return { ok: false, error: name.length < 2 ? "Give it a name." : "Pick 1 to 4 main muscles (up to 6 others)." };
  const taken = (await listExercises(db, user.name)).find(
    (item) => item.name.toLowerCase() === name.toLowerCase() || item.aliases.some((alias) => alias.toLowerCase() === name.toLowerCase())
  );
  if (taken) return { ok: false, error: `That's already on the list as ${taken.name}.` };
  try {
    const id = await saveExerciseDraft(db, user.name, {
      type: "exercise",
      id: "manual",
      action: "create",
      exercise_id: null,
      fields: parsed.data,
      before: null,
      into: null,
      history: { sets: 0, goals: 0 },
      saved_id: null
    });
    revalidatePath("/training");
    return { ok: true, id };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't add that." };
  }
}
