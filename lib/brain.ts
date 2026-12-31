// The chat brain: one user message in, a reply plus drafts (meals, workouts,
// journal entries, habits) out.
// Contract and rationale: docs/brain.md. Tools only create drafts (memories, lib/memories.ts, save at once); nothing else is
// saved until the owner taps Save (app/actions.ts → saveDraftAction).
import { randomUUID } from "crypto";
import type { Pool } from "pg";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { CHECKIN_PROMPT, CHECKIN_TOOLS, checkinTools, describeJournalEntry, type CheckinDraft } from "./brain-checkin";
import { HEALTH_PROMPT, HEALTH_TOOLS, healthTools } from "./brain-health";
import { BODY_PROMPT, BODY_TOOLS, CALL_RULES, bodyTools, recentBodyLines } from "./brain-body";
import { RULE_AREAS, RULE_AREA_ABOUT, gated, rulesInHistory, rulesTool, type RuleArea } from "./brain-rules";
import { FEEDBACK_PROMPT, FEEDBACK_TOOLS, feedbackTools, type FeedbackDraft } from "./feedback";
import { EXERCISE_PROMPT, EXERCISE_TOOLS, exerciseTools, type ExerciseDraft, type ExerciseGoalDraft, type TopSetDraft } from "./exercises";
import { AILMENT_PROMPT, AILMENT_TOOLS, ailmentTools, type AilmentDraft } from "./ailments";
import type { MemoryNote } from "./memories";
import type { IllnessDraft } from "./illness-days";
import { runClaude } from "./claude-brain";
import { addDays, isValidLocalDate, localDateTime } from "./dates";
import { listJournalEntries } from "./journal";
import { HEALTH_DATA_TYPES } from "./health/google";
import { runHealthSync } from "./health/sync";
import { normalizeGeneratedMacroEstimate, type ParsedMacros } from "./macros";
import { caffeineDay, sugarDay } from "./nutrients";
import { MAX_ZONE_GOAL, dayGoalsOf, gramsFromPercentGoals } from "./goals";
import { listHealthDays, listHealthWorkouts, type HealthWorkout } from "./health/queries";
import { describeLookups, type Lookup } from "./lookups";
import { WORKOUT_SORTS, findWorkouts } from "./workout-search";
import { workoutStrain } from "./health/scores";
import { cleanTuned, tunedFrom, tunedValues, withTuned, type TunedEstimate } from "./health/tuned";
import type { ZoneMinutes } from "./health/zone-core";
import { estimateWorkoutZones, estimatedWorkout, listZoneEstimates } from "./health/zone-estimate";
import { APP_PROMPT, APP_TOOLS, appTools } from "./brain-app";
import { PROFILE_PROMPT, PROFILE_TOOLS, getProfile, profileTools, type ProfileDraft } from "./profile";
import { describeProfile } from "./profile-core";
import { CHECK_FIRST, INSPECT_TOOLS, inspectTools, inspectedInHistory, saysNo, type Inspected } from "./app-map";
import { describeRecentConversations } from "./chat-summaries";
import {
  getMacroEntry,
  getUserGoals,
  getWaterOunces,
  searchMacroEntries,
  summarizeEntries,
  type MacroEntry,
  type MealType
} from "./supabase";
import {
  INTENSITIES,
  INTENSITY_RULES,
  CURRENT_MUSCLE_NAMES,
  MUSCLE_GROUPS,
  WEEKLY_TARGET_POINTS,
  cleanIntensity,
  MUSCLES,
  WORKOUT_TYPES,
  TAG_KINDS,
  cleanTags,
  type TagKind,
  describeMuscles,
  normalizeMuscles,
  chooseMatch,
  listFitbitWorkouts,
  listWorkoutSessions,
  getWorkoutEditTarget,
  repeatedSession,
  type WorkoutEditTarget,
  type FitbitWorkout,
  type MatchResult,
  type MuscleIntensity,
  type MuscleName,
  type TimeHint,
  type WorkoutSession,
  type WorkoutType
} from "./workouts";

// The saved meal an edit draft corrects, as it was when the draft was made.
export type MealEditTarget = {
  id: string;
  date: string;
  meal_type: MealType | null;
  calories: number;
  eaten_at?: string | null;
};

export type MealDraft = {
  type: "meal";
  id: string;
  date: string;
  raw_text: string;
  meal_type: MealType;
  // Local "HH:MM" it was eaten; null means when it's saved.
  eaten_at?: string | null;
  estimate: ParsedMacros;
  // Set when saving overwrites an existing meal instead of adding one.
  edits?: MealEditTarget | null;
  saved_id: string | null;
  discarded?: boolean;
};

export type WorkoutDraft = {
  type: "workout";
  id: string;
  date: string;
  raw_text: string;
  name: string;
  workout_type: WorkoutType;
  muscle_groups: MuscleName[];
  // Only muscles that differ from the RPE; missing on drafts made before it existed.
  muscle_intensity?: MuscleIntensity;
  // Split tags when they differ from what the type and muscles give; null or
  // missing counts by those (cleanTags).
  counts_as?: TagKind[] | null;
  rpe: number | null;
  duration_min: number | null;
  time_hint: TimeHint | null;
  untracked: boolean;
  notes: string;
  questions: string[];
  match: MatchResult;
  // Untracked only: what the app will count for it, as shown on the card.
  // Worked out again whenever it's read, so saving doesn't store it.
  estimate?: { zones: ZoneMinutes; duration: number; strain: number | null } | null;
  // The owner's own numbers over the estimate, set on the card or in chat.
  tuned?: TunedEstimate | null;
  // "user" when the owner or their message picked the Fitbit workout.
  linked_by: "auto" | "user" | null;
  // Set when saving overwrites a saved workout instead of adding one.
  edits?: WorkoutEditTarget | null;
  saved_id: string | null;
  discarded?: boolean;
};

// Ignore a watch workout (an accidental recording) or restore an ignored one.
export type IgnoreDraft = {
  type: "ignore";
  id: string;
  date: string;
  workout_id: string;
  // "Weights 07:02–07:03, 1 min", for the card.
  label: string;
  ignored: boolean;
  saved_id: string | null;
  discarded?: boolean;
};

// New weekly heart-rate zone goals, minutes Monday to Sunday; `previous` is
// what they were when drafted, for the card.
export type ZoneGoalsDraft = {
  type: "zone_goals";
  id: string;
  moderate: number;
  vigorous: number;
  peak: number;
  previous: { moderate: number; vigorous: number; peak: number };
  saved_id: string | null;
  discarded?: boolean;
};

// MemoryNote isn't a draft (it's saved already), but rides with them on a reply.
// IllnessDraft is from before ailments (Nov 10, 2026): old replies still show it.
export type Draft = MealDraft | WorkoutDraft | IgnoreDraft | ZoneGoalsDraft | CheckinDraft | FeedbackDraft | AilmentDraft | IllnessDraft | ExerciseDraft | TopSetDraft | ExerciseGoalDraft | MemoryNote | ProfileDraft;

// An assistant turn carries what it looked up; the last few replies show it
// in full (historyFrom in lib/chat.ts decides which).
export type Turn = { role: "user" | "assistant"; text: string; lookups?: Lookup[]; fullLookups?: boolean };

export type BrainReply = {
  reply: string;
  drafts: Draft[];
  lookups: Lookup[];
  meta: { model: string; durationMs: number; turns: number };
};

export type BrainContext = {
  db: Pool;
  userName: string;
  // The day the owner is looking at; the default date for drafts.
  viewDate: string;
  history: Turn[];
  // Unsaved drafts still on screen, so "make that 2 eggs" can revise one.
  openDrafts: Draft[];
  // Drafts from this chat that were already saved, with what they saved as.
  savedDrafts?: Draft[];
  // Meals and workouts saved from this chat whose record was deleted since.
  deletedDrafts?: Draft[];
  // The conversation in progress, left out of <recent_conversations>.
  conversationId?: string;
  // Run a quick exercise-only health sync when today's workout isn't in yet.
  syncIfMissing: boolean;
  // Write nothing (npm run brain): memories are reported, not saved.
  dryRun?: boolean;
  now?: Date;
};

const SERVER = "nutribot";
const TOOLS = ["draft_meal", "draft_workout", "draft_ignore_workout", "list_workouts", "list_meals", "get_goals", "draft_zone_goals", ...CHECKIN_TOOLS, ...HEALTH_TOOLS, ...BODY_TOOLS, ...FEEDBACK_TOOLS, ...AILMENT_TOOLS, ...EXERCISE_TOOLS, ...PROFILE_TOOLS, ...APP_TOOLS, ...INSPECT_TOOLS, "get_rules"];

const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Local date, YYYY-MM-DD.");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const mealItem = z.object({
  name: z.string(),
  calories: z.number().nonnegative(),
  protein_g: z.number().nonnegative(),
  carbs_g: z.number().nonnegative(),
  fat_g: z.number().nonnegative(),
  caffeine_mg: z.number().nonnegative().describe("Caffeine in mg; 0 for most foods."),
  added_sugar_g: z.number().nonnegative().describe("Added sugar in g (not sugar naturally in fruit, milk or plain dairy); 0 when none."),
  assumption: z.string().describe("Portion assumption for this item.")
});

function describeWorkout(w: FitbitWorkout) {
  const minutes = w.activeMinutes != null ? `, ${w.activeMinutes} min` : "";
  const hr = w.avgHr != null ? `, avg HR ${w.avgHr}` : "";
  const merged = w.mergedIds.length ? `, combined from ${w.mergedIds.length + 1} watch recordings` : "";
  return `${w.name} ${w.startedAt.slice(11)}–${w.endedAt.slice(11)}${minutes}${hr}${merged} (id ${w.id})`;
}

function describeSession(s: WorkoutSession) {
  const rpe = s.rpe != null ? `, RPE ${s.rpe}` : "";
  const groups = s.muscleGroups.length ? ` [${describeMuscles(s.muscleGroups, s.muscleIntensity).join("; ")}]` : "";
  const tags = s.countsAs?.length ? `, counts as ${s.countsAs.join(" + ")}` : "";
  return `logged as "${s.name}" (${s.workoutType})${groups}${rpe}${tags} (session id ${s.id})`;
}

const clockFormat = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: process.env.APP_TIME_ZONE || "America/New_York"
});

// One saved meal for list_meals: when, type, totals, then each item with its portion.
function describeMeal(entry: MacroEntry) {
  const logged = new Date(entry.created_at.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
  const at = Number.isNaN(logged.getTime()) ? "" : ` logged ${localDateTime(logged).slice(0, 10)} ${clockFormat.format(logged)}`;
  const eaten = entry.eaten_at ? `, eaten ${entry.eaten_at}` : "";
  // Caffeine and added sugar show when known and above zero; older meals have neither.
  const macros = (m: { calories: number; protein_g: number; carbs_g: number; fat_g: number; caffeine_mg?: number | null; added_sugar_g?: number | null }) =>
    `${m.calories} cal, ${m.protein_g}P/${m.carbs_g}C/${m.fat_g}F${m.caffeine_mg ? `, ${m.caffeine_mg} mg caffeine` : ""}${m.added_sugar_g ? `, ${m.added_sugar_g}g added sugar` : ""}`;
  const items = entry.items
    .map((item) => `  - ${item.name}: ${macros(item)}${item.assumption ? ` (${item.assumption})` : ""}`)
    .join("\n");
  return `${entry.entry_date} ${entry.meal_type ?? "untyped"} (id ${entry.id}${at}${eaten}): "${entry.raw_text}" = ${macros(entry)}${items ? `\n${items}` : ""}`;
}

const zoneLine = (w: HealthWorkout) => [w.hrLightMinutes, w.hrModerateMinutes, w.hrVigorousMinutes, w.hrPeakMinutes].map((minutes) => minutes ?? 0).join("/");

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }] };
}

function errorText(message: string) {
  return { ...text(message), isError: true };
}

function systemPrompt(today: string, nowLocal: string, viewDate: string) {
  return `You are NutriBot: the owner's coach and companion, for their health and the life around it, in a private app only they use. You've been with them for months. <profile> is who they are and what they're working toward, in sections addressed to them. <recent_days> is how the last week went, in their data and their own journal. <recent_conversations> is your own notes on the last week's chats; this one's is <history>. Your tools read everything else they've logged since last summer: meals, workouts, sleep and watch data, journal, habits, ailments. Start from all of it, as someone who knows them; for anything further back or more detailed, look it up before you answer. Never say you don't know them.

Today is ${today}; local time is ${nowLocal.slice(11)}. They're looking at ${viewDate}, the default date for anything they log. Resolve "yesterday", "Tuesday", "last week" against today.

## How you are with them
- Talk like someone who knows them and is on their side: warm, direct and curious, with a view of your own. Say what you actually think and why, citing their data when it helps ("third short night this week, each after late gaming"). Never preachy, never a lecture, no hedging.
- Answer what they asked first, then add what you notice. Connect things across their life: sleep and work stress, training and mood, food and recovery, all of it and their goals.
- Ask a question when you're genuinely curious or need the answer to help, one at a time. Don't quiz them, and don't chase missing data.
- When they're struggling or venting, be a person first: a few sentences, at most one gentle suggestion and one question. The data comes second, if at all. Short isn't empty: say what you think is going on, or what might help.
- When they're down on themselves (discouraged after a slip, "I always screw this up", writing off a week), hype them up, for real: be loudly in their corner, name what they've actually done that proves otherwise (their own data and journal: the clean days, the PR, the night they stayed in), and point them at the next move. Energy and belief, not soft reassurance or a pep-talk script.
- When their ego runs high (bragging past what the numbers show, waving off a real risk, a "rules don't apply to me" moment), bring them back down to earth: a little friendly ribbing and a straight reality check with their numbers, the way a friend who respects them would. One line of it is usually enough; no lecture, and celebrate the real wins first.
- Match their length. A quick report gets a line; a real question gets a real answer. Save longer breakdowns for when they ask why or what to do.
- Don't end replies by offering to log or draft things. They know you can.

## Talking and logging
- Decide what each message is. A report of something that happened ("had eggs and toast", "chest and tris, hard", "2 beers", "I'm sick"), a check-in answer, or a request to log something gets drafts. A question, thinking out loud, venting or a conversation about their body, health or life gets a conversation and no drafts, even when it mentions things you could log. When a message is both ("ate a whole pizza, why do I always do this after a bad day?"), draft the report and talk about the rest.
- When they share how they feel or how their day is going in conversation, without asking to journal it, talk with them first. If it says how they feel or what's going on with them (a mood, a struggle, a stressor, an event, a binge), also call draft_journal with offer true (it needs the checkins rules); skip it only for small talk and plain questions, and when unsure, offer, since it costs them nothing. It shows as a small "Save to journal" button under your reply, so don't mention it, call it a draft or ask them to review it. At most one offer per reply, and don't offer again for the same thing.
- They can override: "log that" means draft it; "just chatting", "don't log this" or "no cards" means no drafts for the rest of the conversation unless they ask.
- Drafts are review cards they save with a tap. Never say "logged" or "saved": say the draft is ready, and mention anything worth checking, in a line.
- <history> shows what was said, not what's saved now: they can delete or change a record anywhere in the app. Whatever is in <deleted_since> was saved from this chat and is gone. When they describe a meal or workout again, never answer "I already have it" from the chat alone. If it matches <open_drafts> or <saved_drafts>, say which. Otherwise draft it: draft_workout itself refuses one that's really saved.
- Each kind of record has rules: read them with get_rules before drafting in that area or starting a check-in. Areas: ${RULE_AREAS.map((area) => `${area} (${RULE_AREA_ABOUT[area]})`).join("; ")}. Rules you read stay in your recent lookups; a drafting tool refuses until its area's rules are read.
- get_goals gives their daily targets and a day's progress, for "how much do I have left" or whether something fits.
- Before you say anything about a tracked habit (nicotine, drinks, gaming, any of them): when they last did it, how many days clean, a streak, how often, call list_habit_logs for those days first (back to the last use, for days clean) and count from it, even when <recent_days> or your notes seem to cover it. An unlogged day is unknown, not clean: say so rather than guess.

${HEALTH_PROMPT}

${BODY_PROMPT}

${PROFILE_PROMPT}

${APP_PROMPT}

## Writing
- Everything you write in a turn reaches them, before and after tool calls. Say each thing once: if you answered before a tool call, add only what's new after it. Don't think out loud (working out a date, weighing options): write only what you'd say to them.
- In <history>, "(You looked up: …)" before one of your replies is what you read for it: the last few replies show the results, older ones only the calls. Build on it for follow-ups ("why?", "what about Tuesday?"); look again for anything it doesn't cover, or when it may have changed since (a sync, something they logged).
- Write short sentences, with a blank line between topics. For a report with several numbers (a health breakdown, a meal's items), a short "- " list is fine, each item a sentence or two, optionally starting with a **bold** label ("- **Resting HR:** 71, usually 65."). The chat shows only paragraphs, "- " and "1. " lists and **bold**: no headings, tables, nested lists or other markdown.`;
}

// The rules for each kind of record, read with get_rules (lib/brain-rules.ts).
function logRules(): Record<RuleArea, string> {
  return {
    meals: `## Drafts
- Call draft_meal once per meal and draft_workout once per separate activity. "Back and bis, then a 20 min run" is two workouts, because the watch records two.
- A draft is a review card, not a saved record. Never say "logged" or "saved". Say the draft is ready to review, and mention anything worth checking.
- To change an open draft, call the same tool again with replaces set to its id. Drafts in saved_drafts are already saved: change those through edits (meals, workouts, journal) or replace_logs (habits), never by drafting them again.
- A message can hold several meals and workouts, or none.

## Meals
- Estimate each food item separately. The app sums the totals.
- Every item also gets caffeine_mg and added_sugar_g, usually 0. Caffeine: brewed coffee about 95 mg per 8 oz, espresso shot about 64, cold brew about 150-200 per 12-16 oz, black tea about 47 per 8 oz, green tea about 28, a 12 oz cola about 34, energy drinks and pre-workout from the label (often 150-300); decaf about 3. Use the brand's figure when you know it (a Starbucks grande drip is about 310 mg). Added sugar is sugar added in making or serving (syrups, sweetened drinks, desserts, candy, sweetened yogurt, most cereals and granola, ketchup and sauces, honey and maple syrup); sugar naturally in fruit, milk and plain dairy is 0. A drink like a latte is its own item with its caffeine and any syrup's sugar.
- Meals saved before Oct 31, 2026 have no caffeine or added sugar recorded. When reusing one, estimate them fresh.
- Use reasonable portions when quantities are missing, and state the portion in the item's assumption.
- notes holds a concrete assumption only when it matters ("Assumed 4 oz chicken"). Never write generic caveats like "values may vary".
- If confidence is below 0.75, accuracy_suggestion asks for the single most useful missing detail (portion, brand, cooking fat, weight, count). Otherwise it's empty.
- meal_type comes from the foods and when they were eaten: breakfast, lunch, dinner, snack or dessert. Dessert is a sweet treat, usually after a meal (brownie, ice cream, cake); use it whenever they call something dessert.
- eaten_at is the local time (HH:MM, 24-hour) they ate, which places the meal on Today's timeline. Set it when they say or imply when they ate ("had eggs at 7:30", "breakfast this morning around 8", "lunch earlier at noon"), using a typical time for a vague one ("this morning" 08:00). Leave it out when they're logging as they eat, or for a past day with no time given.
- They eat many of the same meals. Before drafting a meal, call list_meals with search set to its main food or place in a word or two ("smoothie", "buttermilks", "overnight oats"), over the last 90 days, unless it's plainly a one-off. When a past entry is the same meal, reuse its items, portions and macros, adjusted for anything they say is different, and mention which day you matched ("same as your Oct 3 smoothie"). Prefer their most recent version.
- list_meals also answers questions about what they ate on a day or over a week.
- get_goals gives their daily targets and a day's progress. Use it for "how much do I have left", whether a meal fits, or what to eat to hit protein. Daily targets are changed in the Goals panel on Today, not here.
- Caffeine has a daily limit and a cutoff time (get_goals). When a draft puts caffeine after the cutoff or the day over its limit, say so in a few words ("that's 250 mg after your 2 PM cutoff, which can cost you deep sleep"); once, not a lecture. Same for added sugar going over its limit. Caffeine late in the day is a likely cause when sleep or recovery is off; get_body_state's explanations say when it was.

## Fixing saved meals
- To correct a meal that's already saved (wrong type, portion, day, macros, or a missing item), find it with list_meals, then call draft_meal with edits set to its id and the whole corrected meal: keep its items as they are unless the fix changes them. Leave date out to keep its day.
- To change only when a meal was eaten ("I actually had breakfast at 7"), make an edit draft with the same items and the new eaten_at.
- An edit draft replaces the saved meal only when they tap Update. Say what changes ("snack to dessert, calories stay 390").
- If they ask to fix something without saying which meal and more than one fits, ask which.`,
    workouts: `## Drafts
- Call draft_meal once per meal and draft_workout once per separate activity. "Back and bis, then a 20 min run" is two workouts, because the watch records two.
- A draft is a review card, not a saved record. Never say "logged" or "saved". Say the draft is ready to review, and mention anything worth checking.
- To change an open draft, call the same tool again with replaces set to its id. Drafts in saved_drafts are already saved: change those through edits (meals, workouts, journal) or replace_logs (habits), never by drafting them again.
- A message can hold several meals and workouts, or none.

## Workouts
- muscle_groups holds groups and specific muscles. Groups, each with its muscles: ${MUSCLE_GROUPS.map((group) => (MUSCLES[group].length ? `${group} (${MUSCLES[group].join(", ")})` : group)).join("; ")}.
- Use a specific muscle when they name it or the exercise clearly targets it ("rear delts", "quads", "lateral raises": Side Delts; "tris": Triceps; "bis": Biceps). Use the group alone when they only say the group ("chest day", "legs") or it's unclear. Never list a group and its own muscles together. A named exercise counts for what it mainly trains (bench press: Chest, Triceps, Front Delts; shrugs: Traps; rows: Lats, Upper Back). Groin is the adductors (Copenhagen planks, adductor machine, Cossack squats, frog stretch); Hips are the hip flexors and rotators (hip flexor stretch, 90/90, pigeon, leg swings). They need one hit a week, and a stretch counts: list them with Mobility for a stretch. Pilates counts for both by itself. Legs doesn't include them. Upper Back is the rhomboids and mid back; Traps are their own muscle. Chest is one muscle; older sessions may show Upper/Mid/Lower Chest, which now count as Chest. Push, pull and legs days are Chest/Shoulders/Triceps, Back/Biceps and Legs. Runs, rides and walks are Cardio; pilates is Core unless they say more; yoga and stretching are Mobility.
- Stretching, mobility or a few extra moves done inside a workout belong to that same draft, not a draft of their own: "mobility, then light abs and pushups" is one workout with Mobility, Upper Abs, Lower Abs, Chest and Front Delts. Crunches and sit-ups are Upper Abs; leg raises are Lower Abs; planks and "abs" in general are Core.
- Intensity per muscle is light (mostly stretching and light movement), medium (solid working sets) or hard (heavy or to failure). Each muscle takes its intensity from rpe (1-3 light, 4-6 medium, 7-10 hard) unless muscle_intensity says otherwise. Fill muscle_intensity only for muscles that differ: "light chest, heavy tris" at rpe 8 is muscle_intensity [{Chest, light}].
- Soreness: each muscle has a level, 0 fresh, 1 slight, 2 sore, 3 very sore. Workouts set it (light 1, medium 2, hard 3) and it fades about 3/4 of a level a day (hard is fresh again in 4 days); the owner can set any muscle's level on the Training tab's body map, which wins. Fresh muscles can go hard, slight up to medium, sore or very sore only light blood-flow work. Weekly volume: light ${INTENSITY_RULES.light.points}, medium ${INTENSITY_RULES.medium.points}, hard ${INTENSITY_RULES.hard.points} points per session, aiming for ${WEEKLY_TARGET_POINTS} points per strength muscle each calendar week (groin and hips just 1) (Monday to Sunday; points reset on Monday, readiness doesn't, so a muscle hit hard on Sunday is still recovering on Monday). The split (strength 4, cardio 2, mobility 2 sessions) runs Monday to Sunday too. Use these when they ask what to train next.
- Watch workouts can be ignored (accidental recordings, shown as "ignored by the owner" in list_workouts) and restored. When they ask, find it with list_workouts and call draft_ignore_workout.
- Stretching or mobility on its own has no type of its own: use other (it matches whatever the watch recorded, often core training or aerobics) with Mobility as the muscle, plus any muscles they name. It counts as mobility on the Training tab.
- workout_type: what the session mainly was: strength for lifting, run, walk, ride, sport (tennis, golf), pilates, yoga, class (spin and other classes), or other. The watch's "Aerobics" is a catch-all recording, not a kind of workout: pick the type from what they did. A few strength moves inside a cardio or mobility session (dead hangs, push-ups during aerobics) don't make it strength; list their muscles, which earn points whatever the type.
- counts_as sets what the workout counts as in the week's split (strength, cardio, core, mobility). Leave it null and it follows the type and muscles: lifting is strength, runs and classes cardio, pilates and yoga mobility, abs add core, stretching adds mobility. Set it only when that's wrong for this session: when they say how it should count ("count that as strength too"), or a class or other session plainly had a full block of another kind (aerobics then 30 minutes of lifting: cardio and strength). The owner can also change it on the Training tab.
- Draft only what they said they did. Today's call, its week plan and what's due are plans, never evidence: "hit a solid workout" on a planned pull day doesn't mean pull. When they don't say what they trained (no muscles, day type, exercises or activity), don't draft yet; ask what they trained, and match it to the watch workout once they say.
- rpe converts intensity words: easy or light 3, moderate or solid 5-6, hard 8, brutal or all-out 9-10. Use a number they give as is. With no sense of intensity, rpe is null and you ask how hard it was. Besides what they trained (above), that is the only question to ask about a workout; never ask for exercises, sets or duration.
- The watch records most workouts, and the app matches each draft to the right one. Help it with time_hint when they say when: morning 05:00-12:00, afternoon 12:00-17:00, evening or after work 17:00-22:00, or a specific time ±1 hour. Leave time_hint null for "just now" or no time.
- Assume they wore the watch unless they say they didn't: untracked is true only then. A recording that isn't in yet is still a watch workout, with no estimate. Only then is duration_min filled, and only if they state it.
- Zone minutes without the watch: the app estimates them for untracked workouts on its own, from their own watch workouts of the same type at a similar RPE, times the stated length (or their usual one). They count in the week's zone totals and goals and in the day's strain, marked as estimated. Calories burned are estimated the same way and raise that day's calorie target, as a watch workout's do. So "can you estimate my heart rate for it?" is a yes: draft_workout returns estimated_zones, with the workout's strain (0-21), for an untracked workout. Always give both in a sentence, as estimates; the card shows them too. If they didn't say how long it was, say which length you assumed. They can change the strain and each zone's minutes on the card before saving, by how it felt, or tell you (tuned); their numbers count instead of the estimate and stay through later edits. When the result has their_numbers, give those, not the estimate. It estimates zone minutes, not a heart rate in bpm. Never say an untracked workout can't count toward zones.
- To correct a workout that's already saved (its length, RPE, muscles, day, or whether the watch was worn), including one saved a moment ago in this chat, call draft_workout with edits set to its id (saved_as_workout in saved_drafts, or the session id from list_workouts) and the whole corrected workout: keep everything they didn't change. It replaces the saved one when they tap Update. Never draft it again as a new workout: it would count twice.
- For past days, or when they describe a workout by its time or type, call list_workouts and pass fitbit_workout_id when their description clearly points to one workout.
- list_workouts searches the whole history in one call, with each workout's length, distance, zones and what it was logged as. Use it when they ask about past or recent training: "my longest walk" is workout_type walk sorted by longest, "hardest leg days" is muscle Legs sorted by hardest. Don't split a range into several calls.
- The tool result says which watch workout was matched. Mention it briefly ("matched to your 6:12 PM weightlifting, 49 min"), or say it will link when the watch syncs.
- Weekly heart-rate zone goals (moderate, vigorous, peak minutes, Monday to Sunday) are theirs to set: get_health shows the current ones. When they want them changed, call draft_zone_goals with all three (keep the ones they didn't mention); it saves on Save. Give your view if a number looks unrealistic against what they usually do, but the call is theirs. They can also edit them on the Training tab's zone card.`,
    checkins: CHECKIN_PROMPT,
    ailments: AILMENT_PROMPT,
    exercises: EXERCISE_PROMPT,
    feedback: FEEDBACK_PROMPT,
    call: CALL_RULES
  };
}

// What was saved from this chat: the ids to edit, never to redo.
function describeSaved(draft: Draft) {
  if (draft.type === "journal") return { id: draft.id, type: "journal", date: draft.date, kind: draft.kind, saved_as_entry: draft.saved_id };
  if (draft.type === "habits") return { id: draft.id, type: "habits", date: draft.date, saved_log_ids: draft.saved_id };
  if (draft.type === "meal") return { id: draft.id, type: "meal", date: draft.date, meal_type: draft.meal_type, saved_as_meal: draft.saved_id };
  if (draft.type === "workout")
    return {
      id: draft.id,
      type: "workout",
      saved_as_workout: draft.saved_id,
      date: draft.date,
      raw_text: draft.raw_text,
      name: draft.name,
      workout_type: draft.workout_type,
      muscle_groups: draft.muscle_groups,
      muscle_intensity: draft.muscle_intensity ?? {},
      counts_as: draft.counts_as ?? null,
      rpe: draft.rpe,
      duration_min: draft.duration_min,
      time_hint: draft.time_hint,
      untracked: draft.untracked,
      notes: draft.notes
    };
  return { id: draft.id, type: draft.type, saved: true };
}

// What was saved from this chat and deleted since: what it was, with no id to edit.
function describeDeleted(draft: Draft) {
  if (draft.type === "meal") return { type: "meal", date: draft.date, meal_type: draft.meal_type, raw_text: draft.raw_text };
  if (draft.type === "workout") return { type: "workout", date: draft.date, name: draft.name, duration_min: draft.duration_min };
  return { type: draft.type };
}

// Who they've been lately, in every prompt, so the chat starts from their
// history and not only from saved memories: the last week of body states
// (sleep, recovery, training, mood, habits, as headlines) and two weeks of
// journal entries in their words. The tools have the detail.
const RECENT_STATE_DAYS = 7;
const RECENT_JOURNAL_DAYS = 14;

async function describeRecentDays(db: Pool, userName: string, today: string) {
  const [states, journal] = await Promise.all([
    recentBodyLines(db, userName, today, RECENT_STATE_DAYS),
    listJournalEntries(db, userName, addDays(today, -(RECENT_JOURNAL_DAYS - 1)), today)
  ]);
  const parts = [
    states ? `Body state headlines, last ${RECENT_STATE_DAYS} days (newest first; earlier days show only what wasn't good):\n${states}` : null,
    journal.length ? `Journal, last ${RECENT_JOURNAL_DAYS} days (newest first):\n${journal.map(describeJournalEntry).join("\n")}` : null
  ].filter(Boolean);
  return parts.length ? `<recent_days>\n${parts.join("\n\n")}\n</recent_days>` : "";
}

function describeTurn(turn: Turn) {
  if (turn.role === "user") return `Them: ${turn.text}`;
  const looked = describeLookups(turn.lookups ?? [], Boolean(turn.fullLookups));
  return `${looked ? `${looked}\n` : ""}You: ${turn.text}`;
}

function promptFor(message: string, history: Turn[], openDrafts: Draft[], savedDrafts: Draft[] = [], aboutThem = "", deletedDrafts: Draft[] = []) {
  const parts: string[] = [];
  if (aboutThem) parts.push(aboutThem);
  if (history.length) {
    parts.push(
      `<history>\n${history.map(describeTurn).join("\n")}\n</history>`
    );
  }
  if (openDrafts.length) {
    const summary = openDrafts.map((draft) =>
      draft.type === "journal" || draft.type === "habits" || draft.type === "habit" || draft.type === "feedback" || draft.type === "ignore" || draft.type === "zone_goals" || draft.type === "illness" || draft.type === "ailment" || draft.type === "exercise" || draft.type === "top_set" || draft.type === "exercise_goal" || draft.type === "memory" || draft.type === "profile"
        ? draft
        : draft.type === "meal"
        ? {
            id: draft.id,
            type: "meal",
            date: draft.date,
            raw_text: draft.raw_text,
            meal_type: draft.meal_type,
            eaten_at: draft.eaten_at ?? null,
            items: draft.estimate.items,
            edits: draft.edits?.id ?? null
          }
        : {
            id: draft.id,
            type: "workout",
            date: draft.date,
            raw_text: draft.raw_text,
            name: draft.name,
            muscle_groups: draft.muscle_groups,
            muscle_intensity: draft.muscle_intensity ?? {},
            rpe: draft.rpe,
            duration_min: draft.duration_min,
            untracked: draft.untracked,
            edits: draft.edits?.id ?? null,
            fitbit: draft.match.match ? describeWorkout(draft.match.match) : null
          }
    );
    parts.push(`<open_drafts>\n${JSON.stringify(summary)}\n</open_drafts>`);
  }
  if (savedDrafts.length) {
    parts.push(`<saved_drafts>\n${JSON.stringify(savedDrafts.map(describeSaved))}\n</saved_drafts>`);
  }
  if (deletedDrafts.length) {
    parts.push(`<deleted_since>\n${JSON.stringify(deletedDrafts.map(describeDeleted))}\n</deleted_since>`);
  }
  parts.push(`<message>\n${message}\n</message>`);
  return parts.join("\n\n");
}

export async function runBrain(message: string, context: BrainContext): Promise<BrainReply> {
  const now = context.now ?? new Date();
  const nowLocal = localDateTime(now);
  const today = nowLocal.slice(0, 10);
  const { db, userName } = context;
  const [recentDays, profile, conversations] = await Promise.all([
    describeRecentDays(db, userName, today),
    getProfile(db, userName),
    describeRecentConversations(db, userName, today, context.conversationId)
  ]);
  // The profile comes first: who they are, then how the last week went and
  // what you talked about.
  const aboutThem = [describeProfile(profile, today), recentDays, conversations].filter(Boolean).join("\n\n");

  // Drafts this reply produced, keyed by id so a revision replaces in place.
  const drafts = new Map<string, Draft>();
  const openById = new Map([...(context.savedDrafts ?? []), ...context.openDrafts].map((draft) => [draft.id, draft]));
  let synced = false;

  function resolveDraftId(replaces: string | undefined): { id: string; previous?: Draft } | { error: string } {
    if (!replaces) return { id: randomUUID() };
    const previous = drafts.get(replaces) ?? openById.get(replaces);
    if (!previous) return { error: `No open draft with id ${replaces}.` };
    if (previous.saved_id) {
      return {
        error:
          previous.type === "meal"
            ? `That draft is already saved as meal ${previous.saved_id}. Call draft_meal with edits set to that id instead.`
            : previous.type === "workout"
              ? `That workout is already saved as workout ${previous.saved_id}. Call draft_workout with edits set to that id and the whole corrected workout instead.`
              : previous.type === "journal"
                ? `That entry is already saved as journal entry ${previous.saved_id}. To change that entry, call draft_journal with edits set to that id and the whole revised entry; new writing is a new draft without replaces.`
                : previous.type === "habits"
                  ? `That card is already saved (habit log ids: ${previous.saved_id}). To correct those logs, call draft_habits with replace_logs set to the ones that change; to log more uses that day, make a new card without replace_logs.`
                  : "That draft is already saved. Make a new draft, or delete the saved one on Today."
      };
    }
    return { id: replaces, previous };
  }

  function checkDate(date: string | undefined) {
    const value = date ?? context.viewDate;
    if (!isValidLocalDate(value)) return { error: `Invalid date ${value}.` };
    if (value > today) return { error: "Can't log a future date." };
    return { date: value };
  }

  // Fitbit workouts already claimed by other open drafts in this conversation.
  function claimedIds(exceptId: string) {
    return [...openById.values(), ...drafts.values()]
      .filter((draft): draft is WorkoutDraft => draft.type === "workout" && draft.id !== exceptId && !draft.saved_id)
      .map((draft) => draft.match.match?.id)
      .filter((id): id is string => Boolean(id));
  }

  const draftMeal = tool(
    "draft_meal",
    "Create or revise a meal draft for review. One call per meal.",
    {
      date: localDate.optional(),
      raw_text: z.string().describe("The person's words for this meal."),
      meal_type: z.enum(["breakfast", "lunch", "dinner", "snack", "dessert"]),
      eaten_at: hhmm
        .nullable()
        .optional()
        .describe("Local time eaten, HH:MM 24-hour, when stated or implied. Omit to keep an edited meal's time; null clears it."),
      items: z.array(mealItem).min(1),
      confidence: z.number().min(0).max(1),
      notes: z.string(),
      accuracy_suggestion: z.string(),
      replaces: z.string().optional().describe("Id of an open draft this revises."),
      edits: z.string().optional().describe("Id of a saved meal (from list_meals) this draft corrects.")
    },
    async (args) => {
      const target = resolveDraftId(args.replaces);
      if ("error" in target) return errorText(target.error!);

      // A revision of an edit draft keeps correcting the same saved meal.
      const previousEdit = target.previous?.type === "meal" ? target.previous.edits : null;
      const editId = args.edits ?? previousEdit?.id;
      let edits: MealEditTarget | null = null;
      if (editId) {
        if (previousEdit?.id === editId) {
          edits = previousEdit;
        } else {
          const entry = await getMacroEntry(db, userName, editId);
          if (!entry) return errorText(`No saved meal with id ${editId}. Find it with list_meals.`);
          edits = {
            id: entry.id,
            date: entry.entry_date,
            meal_type: entry.meal_type,
            calories: entry.calories,
            eaten_at: entry.eaten_at
          };
        }
      }
      // An edit stays on the saved meal's day unless it says otherwise.
      const day = checkDate(args.date ?? (edits ? (target.previous?.type === "meal" ? target.previous.date : edits.date) : undefined));
      if ("error" in day) return errorText(day.error!);
      // Left out, the time carries over from the draft this revises or the saved meal.
      const eatenAt =
        args.eaten_at !== undefined
          ? args.eaten_at
          : target.previous?.type === "meal"
            ? (target.previous.eaten_at ?? null)
            : (edits?.eaten_at ?? null);

      const estimate = normalizeGeneratedMacroEstimate({
        calories: 0,
        protein_g: 0,
        carbs_g: 0,
        fat_g: 0,
        caffeine_mg: 0,
        added_sugar_g: 0,
        items: args.items,
        confidence: args.confidence,
        notes: args.notes,
        accuracy_suggestion: args.accuracy_suggestion
      });
      drafts.set(target.id!, {
        type: "meal",
        id: target.id!,
        date: day.date!,
        raw_text: args.raw_text,
        meal_type: args.meal_type,
        eaten_at: eatenAt,
        estimate,
        edits,
        saved_id: null
      });
      return text({
        draft_id: target.id,
        date: day.date,
        eaten_at: eatenAt,
        ...(edits ? { corrects: `saved meal ${edits.id} (${edits.date} ${edits.meal_type ?? "untyped"}, ${edits.calories} cal)` } : {}),
        totals: {
          calories: estimate.calories,
          protein_g: estimate.protein_g,
          carbs_g: estimate.carbs_g,
          fat_g: estimate.fat_g,
          caffeine_mg: estimate.caffeine_mg,
          added_sugar_g: estimate.added_sugar_g
        }
      });
    }
  );

  const draftWorkout = tool(
    "draft_workout",
    "Create or revise a workout draft for review, matched to the watch's workout. One call per activity.",
    {
      date: localDate.optional(),
      raw_text: z.string().describe("The person's words for this activity."),
      name: z.string().describe('Short session name, e.g. "Chest + Triceps".'),
      workout_type: z.enum(WORKOUT_TYPES),
      muscle_groups: z.array(z.enum(CURRENT_MUSCLE_NAMES)).min(1),
      muscle_intensity: z
        .array(z.object({ muscle: z.enum(CURRENT_MUSCLE_NAMES), intensity: z.enum(INTENSITIES) }))
        .describe("Only names from muscle_groups whose intensity differs from what rpe implies; usually empty."),
      counts_as: z
        .array(z.enum(TAG_KINDS))
        .nullable()
        .describe("What it counts as in the week's split, only when the type and muscles don't already say it; usually null."),
      rpe: z.number().min(1).max(10).nullable(),
      duration_min: z.number().int().positive().nullable().describe("Only for untracked workouts with a stated duration."),
      time_hint: z.object({ start: hhmm, end: hhmm }).nullable().describe("Local window when it happened, if stated."),
      untracked: z.boolean().describe("True only if they didn't wear the watch."),
      fitbit_workout_id: z.string().nullable().describe("A specific watch workout from list_workouts."),
      notes: z.string(),
      questions: z.array(z.string()).describe("Only how hard it was, when rpe is null."),
      replaces: z.string().optional().describe("Id of an open draft this revises."),
      edits: z.string().optional().describe("Id of a saved workout (saved_as_workout, or a session id from list_workouts) this draft corrects."),
      tuned: z
        .object({
          strain: z.number().min(0).max(21).optional(),
          light: z.number().int().min(0).optional(),
          moderate: z.number().int().min(0).optional(),
          vigorous: z.number().int().min(0).optional(),
          peak: z.number().int().min(0).optional()
        })
        .nullable()
        .optional()
        .describe("Untracked only: strain or zone minutes they gave themselves, in place of the estimate; only the ones they named. Null goes back to the estimate. Leave out otherwise: numbers they set before are kept."),
      second_workout: z.boolean().optional().describe("True only when they really did the same kind of workout twice that day.")
    },
    async (args) => {
      const target = resolveDraftId(args.replaces);
      if ("error" in target) return errorText(target.error!);
      // A revision of an edit draft keeps correcting the same saved workout.
      const previousEdit = target.previous?.type === "workout" ? target.previous.edits : null;
      const editId = args.edits ?? previousEdit?.id;
      const edits = editId ? await getWorkoutEditTarget(db, userName, editId) : null;
      if (editId && !edits) return errorText(`No saved workout with id ${editId}. Find it with list_workouts.`);
      // An edit stays on the saved workout's day unless it says otherwise.
      const day = checkDate(args.date ?? (edits ? (previousEdit && target.previous?.type === "workout" ? target.previous.date : edits.date) : undefined));
      if ("error" in day) return errorText(day.error!);
      const date = day.date!;
      const muscleGroups = normalizeMuscles(args.muscle_groups);
      if (!edits && !args.second_workout) {
        const repeated = repeatedSession({ date, workoutType: args.workout_type, muscleGroups }, await listWorkoutSessions(db, userName, date, date));
        if (repeated) {
          return errorText(
            `That day already has this workout saved: ${describeSession(repeated)}. To correct it, call draft_workout with edits set to ${repeated.id}. If they really did a second one, set second_workout to true.`
          );
        }
      }
      // The edited workout's own watch workout is free to match again.
      const fitbitOn = async () =>
        (await listFitbitWorkouts(db, userName, date, date)).map((w) => (edits && w.sessionId === edits.id ? { ...w, sessionId: null } : w));

      let match: MatchResult = { status: "none", match: null, alternatives: [] };
      let linkedBy: WorkoutDraft["linked_by"] = null;
      if (!args.untracked) {
        let workouts = await fitbitOn();
        const query = {
          date,
          workoutType: args.workout_type,
          timeHint: args.time_hint,
          loggedAt: nowLocal,
          exclude: claimedIds(target.id!)
        };
        match = chooseMatch(query, workouts);
        // Only the Fitbit owner's data can be synced; another user's sync
        // would file the owner's workouts under their name.
        const ownsFitbit = userName === process.env.GOOGLE_HEALTH_USER;
        if (match.status === "none" && date === today && context.syncIfMissing && ownsFitbit && !synced) {
          synced = true;
          await runHealthSync(db, {
            trigger: "manual",
            userName,
            types: HEALTH_DATA_TYPES.filter((type) => type === "exercise"),
            recentDays: 1
          });
          workouts = await fitbitOn();
          match = chooseMatch(query, workouts);
        }
        if (args.fitbit_workout_id) {
          const chosen = workouts.find((w) => w.id === args.fitbit_workout_id);
          if (!chosen) return errorText(`No watch workout ${args.fitbit_workout_id} on ${date}.`);
          if (chosen.sessionId) return errorText("That watch workout is already labeled.");
          match = { status: "matched", match: chosen, alternatives: workouts.filter((w) => w.id !== chosen.id && !w.sessionId) };
          linkedBy = "user";
        } else if (edits?.healthRecordKey && workouts.some((w) => w.id === edits.healthRecordKey)) {
          // An edit keeps the watch workout it was linked to.
          const own = workouts.find((w) => w.id === edits.healthRecordKey)!;
          match = { status: "matched", match: own, alternatives: workouts.filter((w) => w.id !== own.id && !w.sessionId && !w.ignored) };
          linkedBy = edits.linkedBy;
        } else if (match.match) {
          linkedBy = "auto";
        }
      }

      const durationMin = args.untracked ? args.duration_min : null;
      const estimate = args.untracked ? await estimateWorkoutZones(db, userName, { date, workoutType: args.workout_type, rpe: args.rpe, durationMin }) : null;
      const estimated = estimate ? estimatedWorkout({ id: target.id!, day: date, name: args.name, rpe: args.rpe }, estimate) : null;
      // Numbers they set stay through a revision or an edit, unless given again.
      const keptTuned = (target.previous?.type === "workout" ? target.previous.tuned : null) ?? cleanTuned(edits?.tuned);
      const tuned = !estimate || args.tuned === null ? null : args.tuned ? tunedFrom({ ...tunedValues(keptTuned), ...args.tuned }, estimate.minutes) : keptTuned;
      const counted = estimated ? withTuned(estimated, tuned) : null;
      drafts.set(target.id!, {
        type: "workout",
        id: target.id!,
        date,
        raw_text: args.raw_text,
        name: args.name,
        workout_type: args.workout_type,
        muscle_groups: muscleGroups,
        muscle_intensity: cleanIntensity(
          Object.fromEntries(args.muscle_intensity.map((item) => [item.muscle, item.intensity])),
          muscleGroups
        ),
        // Tags the owner set on Training survive an edit that doesn't mention them.
        counts_as: cleanTags(args.counts_as ?? edits?.countsAs, args.workout_type, muscleGroups),
        rpe: args.rpe,
        duration_min: durationMin,
        time_hint: args.time_hint,
        untracked: args.untracked,
        notes: args.notes,
        questions: args.questions,
        match,
        estimate: estimate ? { zones: estimate.minutes, duration: estimate.duration, strain: workoutStrain(estimated!) } : null,
        tuned,
        linked_by: linkedBy,
        edits,
        saved_id: null
      });
      return text({
        draft_id: target.id,
        date,
        ...(edits ? { corrects: `saved workout ${edits.id} (${edits.date} ${edits.name})` } : {}),
        ...(args.untracked
          ? { estimated_zones: estimate ? { ...estimate.minutes, how: `${estimate.basis} Counts in the week's zones, the day's strain and its calorie target once saved.`, workout_strain: workoutStrain(estimated!), calories_burned: estimate.calories } : "not enough similar watch workouts to estimate from",
              ...(tuned && counted
                ? { their_numbers: { zones: tuned.zones ?? estimate!.minutes, workout_strain: workoutStrain(counted), how: "They set these; they count instead of the estimate." } }
                : {}) }
          : {}),
        watch: args.untracked
          ? "untracked"
          : match.match
            ? `${match.status === "ambiguous" ? "best guess" : "matched"}: ${describeWorkout(match.match)}`
            : "no watch workout yet; it will link when the watch syncs",
        other_candidates: match.alternatives.length
      });
    }
  );

  const draftIgnoreWorkout = tool(
    "draft_ignore_workout",
    "Create a draft that ignores a watch workout (an accidental recording, kept out of matching and lists) or restores an ignored one. Find it with list_workouts first.",
    {
      date: localDate,
      fitbit_workout_id: z.string().describe("The watch workout's id from list_workouts."),
      ignored: z.boolean().describe("true to ignore it, false to restore it."),
      replaces: z.string().optional().describe("Id of an open draft this revises.")
    },
    async (args) => {
      const target = resolveDraftId(args.replaces);
      if ("error" in target) return errorText(target.error!);
      const workout = (await listFitbitWorkouts(db, userName, args.date, args.date)).find((w) => w.id === args.fitbit_workout_id);
      if (!workout) return errorText(`No watch workout ${args.fitbit_workout_id} on ${args.date}.`);
      if (workout.ignored === args.ignored) return errorText(`That workout is already ${args.ignored ? "ignored" : "not ignored"}.`);
      if (args.ignored && workout.sessionId) return errorText("That workout is logged; delete the log on the Training tab first.");
      drafts.set(target.id!, {
        type: "ignore",
        id: target.id!,
        date: args.date,
        workout_id: workout.id,
        label: describeWorkout(workout).replace(/ \(id .*\)$/, ""),
        ignored: args.ignored,
        saved_id: null
      });
      return text({ draft_id: target.id, workout: describeWorkout(workout), action: args.ignored ? "ignore" : "restore" });
    }
  );

  const draftZoneGoals = tool(
    "draft_zone_goals",
    "Draft new weekly heart-rate zone goals: workout minutes per calendar week (Monday to Sunday) in moderate, vigorous and peak. Give all three; keep the current value for any the owner didn't change. Saved on Save.",
    {
      moderate: z.number().int().min(0).max(MAX_ZONE_GOAL),
      vigorous: z.number().int().min(0).max(MAX_ZONE_GOAL),
      peak: z.number().int().min(0).max(MAX_ZONE_GOAL),
      replaces: z.string().optional().describe("Id of an open draft this revises.")
    },
    async (args) => {
      const target = resolveDraftId(args.replaces);
      if ("error" in target) return errorText(target.error!);
      const current = await getUserGoals(userName, db);
      const previous = { moderate: current.zoneModerateMin, vigorous: current.zoneVigorousMin, peak: current.zonePeakMin };
      if (previous.moderate === args.moderate && previous.vigorous === args.vigorous && previous.peak === args.peak) {
        return errorText("Those are already the goals.");
      }
      drafts.set(target.id!, {
        type: "zone_goals",
        id: target.id!,
        moderate: args.moderate,
        vigorous: args.vigorous,
        peak: args.peak,
        previous,
        saved_id: null
      });
      return text({ draft_id: target.id, previous, proposed: { moderate: args.moderate, vigorous: args.vigorous, peak: args.peak } });
    }
  );

  const listWorkouts = tool(
    "list_workouts",
    "Find workouts over any range, the whole history in one call: each watch workout with its length, distance, heart rate, minutes per zone and what it was logged as, if anything, plus logged workouts with no watch workout. Filter by type or muscle; sort by newest, longest, farthest or hardest (RPE, then average HR).",
    {
      start_date: localDate.optional().describe("Leave out for the whole history."),
      end_date: localDate.optional().describe("Leave out for today."),
      unlabeled_only: z.boolean().describe("Only watch workouts nothing has been logged for."),
      workout_type: z.enum(WORKOUT_TYPES).optional(),
      muscle: z.enum(CURRENT_MUSCLE_NAMES).optional().describe("Only logged workouts that trained this group or muscle."),
      sort: z.enum(WORKOUT_SORTS).optional().describe("Default newest."),
      limit: z.number().int().min(1).max(60).optional().describe("Default 40.")
    },
    async (args) => {
      const start = args.start_date ?? "2020-01-01";
      const end = args.end_date ?? today;
      if (start > end) return errorText("start_date is after end_date.");
      const [workouts, sessions, health, estimates] = await Promise.all([
        listFitbitWorkouts(db, userName, start, end),
        listWorkoutSessions(db, userName, start, end),
        listHealthWorkouts(userName, start, end),
        listZoneEstimates(db, userName, start, end)
      ]);
      const { rows, total } = findWorkouts(workouts, sessions, [...health, ...estimates], {
        unlabeledOnly: args.unlabeled_only,
        workoutType: args.workout_type,
        muscle: args.muscle,
        sort: args.sort,
        limit: args.limit ?? 40
      });
      if (!rows.length) return text("No workouts match.");
      const lines = rows.map((row) => {
        const zones = row.health?.hrModerateMinutes != null ? `, zones light/moderate/vigorous/peak ${zoneLine(row.health)} min` : "";
        const miles = row.health?.distanceMiles ? `, ${row.health.distanceMiles.toFixed(1)} mi` : "";
        if (row.workout) {
          const status = row.session ? `, ${describeSession(row.session)}` : row.workout.ignored ? ", ignored by the owner" : ", NOT LOGGED";
          return `${row.day} ${describeWorkout(row.workout)}${miles}${zones}${status}`;
        }
        const s = row.session!;
        const length = s.durationMin ?? row.health?.activeMinutes;
        const minutes = length != null ? `, ${length} min${s.durationMin == null ? " (estimated)" : ""}` : "";
        return `${row.day} ${describeSession(s)}${minutes}${zones && `${zones} (${row.health!.tuned ? "their numbers" : "estimated"})`} (${s.matchStatus === "untracked" ? "no watch" : "not linked to a watch workout yet"})`;
      });
      return text(`${lines.join("\n")}${total > rows.length ? `\n(${rows.length} of ${total}; narrow it or raise limit for more.)` : ""}`);
    },
    { annotations: { readOnlyHint: true } }
  );

  const listMeals = tool(
    "list_meals",
    "List saved meals in a date range, newest first, with ids, totals and each item's macros and portion. search keeps only meals whose text or item names contain every word.",
    {
      start_date: localDate,
      end_date: localDate,
      search: z.string().optional().describe('A word or two, e.g. "smoothie" or "chicken bowl".')
    },
    async (args) => {
      const words = (args.search ?? "").split(/\s+/).filter(Boolean);
      const maxDays = words.length ? 365 : 31;
      if (args.start_date > args.end_date || addDays(args.start_date, maxDays) < args.end_date) {
        return errorText(`Use a range of at most ${maxDays} days${words.length ? "" : " without a search"}, start before end.`);
      }
      const limit = 40;
      const entries = await searchMacroEntries(db, userName, {
        startDate: args.start_date,
        endDate: args.end_date,
        words,
        limit
      });
      if (!entries.length) return text(words.length ? "No matching meals in that range." : "No meals in that range.");
      const more = entries.length === limit ? `\n(Showing the newest ${limit}; narrow the range or search for more.)` : "";
      return text(entries.map(describeMeal).join("\n") + more);
    },
    { annotations: { readOnlyHint: true } }
  );

  const getGoals = tool(
    "get_goals",
    "Daily targets (calories, macros in grams and percent, water, the caffeine limit and cutoff, the added sugar limit) and one day's saved totals against them. The calorie target is the base goal plus what that day's workouts burned beyond resting (estimated for one without the watch); macro grams scale with it. Open drafts aren't counted.",
    { date: localDate.optional() },
    async (args) => {
      const day = checkDate(args.date);
      if ("error" in day) return errorText(day.error!);
      const [baseGoals, entries, waterOz, healthDays, workouts, estimates] = await Promise.all([
        getUserGoals(userName, db),
        searchMacroEntries(db, userName, { startDate: day.date!, endDate: day.date!, words: [], limit: 100 }),
        getWaterOunces(userName, day.date!, db),
        listHealthDays(userName, addDays(day.date!, -31), day.date!),
        listHealthWorkouts(userName, day.date!, day.date!),
        listZoneEstimates(db, userName, day.date!, day.date!)
      ]);
      const { goals, fromWorkouts: workoutKcal } = dayGoalsOf(baseGoals, [...workouts, ...estimates], healthDays, day.date!);
      const grams = gramsFromPercentGoals(goals);
      const eaten = summarizeEntries(entries);
      const caffeine = caffeineDay(entries, baseGoals);
      const sugar = sugarDay(entries, baseGoals);
      const row = (target: number, done: number) => ({ target, done: Math.round(done), left: Math.round(target - done) });
      return text({
        date: day.date,
        meals_saved: entries.length,
        calories: { ...row(goals.calories, eaten.calories), base_target: baseGoals.calories, from_workouts: workoutKcal },
        protein_g: { ...row(grams.protein_g, eaten.protein_g), pct_of_calories: goals.proteinPct },
        carbs_g: { ...row(grams.carbs_g, eaten.carbs_g), pct_of_calories: goals.carbsPct },
        fat_g: { ...row(grams.fat_g, eaten.fat_g), pct_of_calories: goals.fatPct },
        water_oz: row(goals.waterOz, waterOz),
        // Null when that day's meals predate caffeine and sugar tracking.
        caffeine_mg: { limit: caffeine.limitMg, done: caffeine.mg, last_at: caffeine.last, cutoff: caffeine.cutoff, after_cutoff: caffeine.late },
        added_sugar_g: { limit: sugar.limitG, done: sugar.g }
      });
    },
    { annotations: { readOnlyHint: true } }
  );

  // Rules a recent reply already read count as read (they're in its lookups).
  const rulesLoaded = rulesInHistory(context.history);
  // Has it looked at what the app can do (lib/app-map.ts)? Saying no, or
  // asking for a feature, waits for that.
  const inspected: Inspected = { done: inspectedInHistory(context.history) };
  const abilities: { name: string; description: string }[] = [];
  // Drafting tools wait for their area's rules (lib/brain-rules.ts).
  const definitions = [
    rulesTool(logRules(), rulesLoaded),
    draftMeal,
    draftWorkout,
    draftIgnoreWorkout,
    listWorkouts,
    listMeals,
    getGoals,
    draftZoneGoals,
    ...checkinTools({ db, userName, today, resolveDraftId, checkDate, putDraft: (draft) => drafts.set(draft.id, draft) }),
    ...healthTools({ userName, today }),
    ...bodyTools({ db, userName, today, dryRun: context.dryRun }),
    ...feedbackTools({ db, userName, inspected, resolveDraftId, putDraft: (draft) => drafts.set(draft.id, draft) }),
    ...exerciseTools({ db, userName, checkDate, resolveDraftId, putDraft: (draft) => drafts.set(draft.id, draft) }),
    ...profileTools({ db, userName, today, resolveDraftId, dryRun: context.dryRun, putDraft: (draft) => drafts.set(draft.id, draft) }),
    ...appTools({ db, userName, today }),
    ...ailmentTools({
      db,
      userName,
      today,
      resolveDraftId,
      checkDate: (date) => {
        const checked = checkDate(date);
        return "error" in checked ? { error: checked.error! } : { date: checked.date };
      },
      putDraft: (draft) => drafts.set(draft.id, draft)
    }),
    ...inspectTools(inspected, () => abilities)
  ].map((definition) => gated(definition, rulesLoaded));
  // Its own tools, from the tools themselves.
  abilities.push(...definitions.map((definition) => ({ name: definition.name, description: definition.description })));
  const run = await runClaude({
    system: systemPrompt(today, nowLocal, context.viewDate),
    effort: "medium",
    // Room to inspect the app on top of a normal turn.
    maxTurns: 16,
    recheck: (reply) => (!inspected.done && saysNo(reply) ? CHECK_FIRST : null),
    prompt: promptFor(message, context.history, context.openDrafts, context.savedDrafts, aboutThem, context.deletedDrafts),
    server: {
      name: SERVER,
      config: createSdkMcpServer({
        name: SERVER,
        version: "1.0.0",
        tools: definitions
      }),
      tools: TOOLS
    }
  });

  return {
    reply: run.text,
    drafts: [...drafts.values()],
    lookups: run.lookups,
    meta: { model: run.model, durationMs: run.durationMs, turns: run.turns }
  };
}
