// The daily call (docs/body-state.md, The call): what to do today. Code sets
// the limits (guardrails) from the body state; Claude makes the call inside
// them each morning and writes the coach note; code checks it and falls back
// to the rules. Stored on the day's body state row (body_states.call).
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import type { Pool } from "pg";
import { z } from "zod";
import { runClaude } from "../claude-brain";
import { addDays, localDateTime } from "../dates";
import { listJournalEntries } from "../journal";
import { appendAssistantMessage, currentConversation } from "../chat";
import { getProfile } from "../profile";
import { describeProfile } from "../profile-core";
import { describeRecentConversations, summarizeConversations } from "../chat-summaries";
import { describeLastDays } from "./last-days";
import { INTENSITIES, INTENSITY_RULES, TRACKED_MUSCLES, HIP_TARGET_POINTS, WEEKLY_TARGET_POINTS, loadOf, targetOf, muscleCapReasonsOn, sameWorkoutQuestions, weekStartOf, type Intensity, type TrackedMuscle } from "../workouts";
import { callOf, morningBrief } from "./brief";
import { buildBodyState } from "./build";
import { limitsLine, musclesLine, severityLabel } from "../ailments-core";
import { loadBodySources } from "./load";
import { codeRecap, describeLastWeek, isRecapDay, lastWeekOf } from "./recap";
import { saveBodyState } from "./store";
import type { BodySources, BodyState } from "./types";

export const CALL_KINDS = ["rest", "walk", "mobility", "cardio", "strength"] as const;
export type CallKind = (typeof CALL_KINDS)[number];

export type PlannedDay = {
  day: string; // "Sat"
  headline?: string;
  work?: { muscle: TrackedMuscle; intensity: Intensity }[];
  accessory?: TrackedMuscle[];
  note?: string; // why this day, a sentence
  plan?: string; // the first evening's text-only plan
  // The owner planned this day themselves (added Nov 28, 2026): later calls
  // keep it as they said unless their body or the guardrails say otherwise.
  theirs?: boolean;
};

// Since December 5, 2026 only illness and a bad (3) injury are limits; the
// rest (readiness, soreness, the training rules) is advice the call weighs
// and may go past with a reason, and the owner can override in chat.
export type Guardrails = {
  rest: boolean; // no training today: rest, a walk or easy mobility
  maxIntensity: Intensity;
  allowedKinds: CallKind[];
  // Each muscle's most today; null is out. `advised` is the app's caution
  // (null: better skipped), with why.
  muscles: { muscle: TrackedMuscle; max: Intensity | null; because: string | null; advised?: Intensity | null; advisedBecause?: string | null }[];
  because: string[]; // what set the limits, in words
  // What the app advises beyond the limits, in words (added Dec 5, 2026):
  // readiness, and the most it suggests overall.
  advice?: string[];
  advisedIntensity?: Intensity;
  // Open injuries and pain below bad, for Claude to weigh (added Nov 10,
  // 2026): the muscles each affects, and the words a reason must use to
  // work them past light.
  ailments?: { name: string; severity: string; day: number; bodyParts: string[]; affects: TrackedMuscle[] }[];
  // The days left in the calendar week after today ("Sat", "Sun"), each of
  // which the call plans (added Nov 13, 2026). Empty on Sunday.
  weekLeft?: string[];
};

const weekdayShort = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });

// The days after `date` through its Sunday.
export function weekDaysLeft(date: string): string[] {
  const days: string[] = [];
  for (let day = addDays(date, 1); day <= addDays(weekStartOf(date), 6); day = addDays(day, 1)) {
    days.push(weekdayShort.format(new Date(`${day}T00:00:00Z`)));
  }
  return days;
}

export type DailyCall = {
  kind: CallKind;
  dayType: string | null; // "Pull day", for strength
  work: { muscle: TrackedMuscle; intensity: Intensity }[];
  accessory: TrackedMuscle[];
  headline: string; // "Easy pull day", "Rest today"
  note: string; // the coach note, 2-4 sentences
  reasons: string[]; // short evidence rows
  // How the plan treats each open injury or pain (added Nov 10, 2026).
  ailments?: { name: string; plan: string }[];
  ask: string | null; // the one question for the owner
  source: "claude" | "rules";
  madeAt: string; // local "YYYY-MM-DDTHH:MM"
  revised?: string | null; // why the chat changed it during the day
  // The rest of the week after today, a day each through Sunday, planned so
  // every muscle reaches its weekly points (added Nov 13, 2026). Planned
  // like today: a headline, the muscles and how hard, and why. Calls from
  // the first evening carry only `plan`, a line of text.
  week?: PlannedDay[];
  // Monday's recap of the week that just ended, a few lines above the brief
  // (added Dec 5, 2026). Chat revisions keep it.
  recap?: string | null;
};

const RANK: Record<Intensity, number> = { light: 0, medium: 1, hard: 2 };
const lower = (a: Intensity, b: Intensity) => (RANK[a] <= RANK[b] ? a : b);

// The hard edges of the day, and the advice inside them. Limits only take
// things away; the strictest wins. Only illness and a bad (3) injury limit;
// readiness, soreness and the training rules advise (Dec 5, 2026).
export function guardrailsOf(state: BodyState, sources: Pick<BodySources, "sessions">): Guardrails {
  const { illness, training } = state.physical;
  const readiness = training.readiness;
  const because: string[] = [];
  const advice: string[] = [];
  let rest = false;
  let max: Intensity = "hard";
  let advised: Intensity = "hard";
  let kinds: CallKind[] = [...CALL_KINDS];
  const severity = illness.phase === "sick" ? (illness.told?.severity ?? 2) : 0;
  if (severity >= 2) {
    rest = true;
    max = "light";
    kinds = ["rest", "walk"];
    because.push(`Sick (${illness.headline}): rest, a walk at most.`);
  } else if (severity === 1) {
    max = "light";
    because.push("Mildly sick: light only.");
  } else if (illness.phase === "recovering" || illness.phase === "early_signs") {
    max = "medium";
    because.push(illness.phase === "recovering" ? "Easing back after being sick: nothing hard." : "Early signs of getting sick: nothing hard.");
  }
  if (readiness?.level === "rest") {
    advised = "light";
    advice.push(`Readiness says rest (a walk or mobility): ${readiness.reasons.join(", ")}.`);
  } else if (readiness?.level === "easy") {
    advised = "medium";
    advice.push(`Readiness says easy, nothing hard: ${readiness.reasons.join(", ")}.`);
  }
  // Open injuries and pain (docs/ailments.md). Only a bad (3) one sets hard
  // limits: its region out, nothing hard. The rest Claude weighs: they're
  // listed in `ailments`, and working their muscles past light needs a reason
  // that names them (checkCall).
  const open = (state.physical.ailments?.open ?? []).filter((item) => item.phase === "active" && item.kind !== "illness");
  const resting = new Map<TrackedMuscle, string>();
  for (const item of open) {
    for (const muscle of item.limits.out) if (!resting.has(muscle)) resting.set(muscle, `${item.name.toLowerCase()}, resting`);
    const line = limitsLine(item.limits);
    if (line) because.push(`${item.name} is bad (day ${item.day}): ${line.toLowerCase()}.`);
    if (item.limits.noHard) max = lower(max, "medium");
  }
  const ailments = open.map((item) => ({
    name: item.name,
    severity: severityLabel(item.kind, item.severity),
    day: item.day,
    bodyParts: item.bodyParts,
    affects: item.affects
  }));
  // Next up's rules skip the muscles an ailment affects; here that's Claude's call.
  const weighed = new Set(open.map((item) => item.name.toLowerCase()));
  if (rest) kinds = kinds.filter((kind) => kind !== "strength" && kind !== "cardio");
  const caps = muscleCapReasonsOn(sources.sessions, state.meta.date);
  const outBy = new Map(training.muscles.map((item) => [item.muscle, item.out]));
  const muscles = TRACKED_MUSCLES.map((muscle) => {
    if (resting.has(muscle)) return { muscle, max: null, because: resting.get(muscle)! };
    const limit = { muscle, max, because: null };
    const out = outBy.get(muscle) ?? null;
    if (out && !weighed.has(out)) return { ...limit, advised: null, advisedBecause: out };
    const cap = caps.get(muscle) ?? { max: "hard" as Intensity, because: null };
    const most = lower(lower(advised, cap.max), max);
    if (most === max) return limit;
    const why = RANK[cap.max] < RANK[advised] ? cap.because : readiness?.level !== "normal" ? `readiness says ${readiness?.level}` : cap.because;
    return { ...limit, advised: most, advisedBecause: why };
  });
  return {
    rest,
    maxIntensity: max,
    allowedKinds: kinds,
    muscles,
    ailments,
    because,
    advice,
    advisedIntensity: lower(advised, max),
    weekLeft: weekDaysLeft(state.meta.date)
  };
}

// The call the rules make: Training's suggestion with illness and readiness.
export function rulesCall(state: BodyState, madeAt: string): DailyCall {
  const pick = state.physical.training.suggested;
  const brief = morningBrief(state);
  const headline = callOf(state).replace(/^./, (letter) => letter.toUpperCase());
  return {
    kind: pick.name ? "strength" : state.physical.illness.phase === "sick" ? "rest" : "mobility",
    dayType: pick.name,
    work: pick.work,
    accessory: [],
    headline,
    note: [brief.text, pick.note].filter(Boolean).join(" "),
    reasons: state.physical.training.readiness?.reasons ?? [],
    // The rules skip whatever an open injury affects.
    ailments: (state.physical.ailments?.open ?? [])
      .filter((item) => item.phase === "active" && item.kind !== "illness")
      .map((item) => ({ name: item.name, plan: item.affects.length ? `Skipping ${musclesLine(item.affects)} work.` : "Nothing in training loads it." })),
    ask: ailmentAsk(state),
    source: "rules",
    madeAt
  };
}

// The morning's follow-up on open ailments not reported today: "How's the
// right shoulder today?" Every morning until it's over (the owner, Nov 10, 2026).
export function ailmentAsk(state: BodyState): string | null {
  const names = (state.physical.ailments?.open ?? [])
    .filter((item) => item.phase === "active" && item.reportedOn !== state.meta.date)
    .map((item) => item.name.toLowerCase());
  if (!names.length) return null;
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and the ${names.at(-1)}` : names[0];
  return `How's the ${list} today?`;
}

// What breaks a guardrail, or null when the call fits.
export function checkCall(call: Pick<DailyCall, "kind" | "work" | "accessory"> & Partial<Pick<DailyCall, "ailments" | "week">>, guardrails: Guardrails): string | null {
  if (!guardrails.allowedKinds.includes(call.kind)) return `Kind ${call.kind} isn't allowed today; allowed: ${guardrails.allowedKinds.join(", ")}.`;
  if (call.kind !== "strength" && call.work.length) return "Only a strength call lists muscles to work.";
  if (call.kind === "strength" && !call.work.length) return "A strength call needs muscles to work.";
  const capOf = new Map(guardrails.muscles.map((item) => [item.muscle, item]));
  for (const item of call.work) {
    const cap = capOf.get(item.muscle);
    if (!cap || cap.max == null) return `${item.muscle} is out today (${cap?.because ?? "not allowed"}).`;
    if (RANK[item.intensity] > RANK[cap.max]) return `${item.muscle} can be ${cap.max} at most today.`;
  }
  for (const muscle of call.accessory) {
    if (capOf.get(muscle)?.max == null) return `${muscle} is out today, so it can't be an accessory.`;
  }
  // Each open injury or pain is weighed, and the call says how it treats it
  // (the judgment the evals check).
  for (const ailment of guardrails.ailments ?? []) {
    if (!call.ailments?.some((item) => item.name === ailment.name && item.plan.trim())) {
      return `Say in ailments how today's plan treats the ${ailment.name.toLowerCase()} (${ailment.severity.toLowerCase()}, day ${ailment.day}).`;
    }
  }
  // The rest of the week: one line per day left, in order (code checks it
  // answered, not what it planned).
  if (guardrails.weekLeft) {
    const days = (call.week ?? []).map((item) => item.day);
    if (days.join() !== guardrails.weekLeft.join()) {
      return guardrails.weekLeft.length
        ? `Plan the rest of the week in week: one line each for ${guardrails.weekLeft.join(", ")}, in that order.`
        : "Today is the last day of the week: week is empty.";
    }
  }
  return null;
}

const muscle = z.enum(TRACKED_MUSCLES as unknown as [TrackedMuscle, ...TrackedMuscle[]]);
export const callShape = {
  kind: z.enum(CALL_KINDS),
  day_type: z.string().nullable().describe('For strength: "Push day", "Pull day", "Leg day", "Arm day", "Shoulder day" or your own short name; null otherwise.'),
  work: z.array(z.object({ muscle, intensity: z.enum(INTENSITIES) })).describe("Strength only: the muscles to train and how hard; empty otherwise."),
  accessory: z.array(muscle).describe("A light finisher or two outside the day, or empty."),
  headline: z.string().min(3).max(60).describe('A few words: "Easy pull day", "Rest today".'),
  note: z.string().min(20).max(700).describe("The coach note: 2-4 sentences."),
  reasons: z.array(z.string().max(120)).max(4).describe('Short evidence rows: "Recovery 23, red", "4 drinks last night".'),
  ask: z.string().max(160).nullable().describe("One question for the owner, or null."),
  ailments: z
    .array(z.object({ name: z.string().describe("Exactly as in guardrails.ailments."), plan: z.string().min(3).max(160) }))
    .describe("One per open injury or pain in guardrails.ailments: how today's plan treats it (\"skipping pressing and rows, light band work only\", \"legs don't load it, training as normal\"). Empty when none is open."),
  week: z
    .array(
      z.object({
        day: z.string().describe('As in guardrails.weekLeft: "Sat".'),
        headline: z.string().min(3).max(60).describe('Like today\'s: "Push day", "Rest or a walk".'),
        work: z.array(z.object({ muscle, intensity: z.enum(INTENSITIES) })).describe("The muscles to train and how hard; empty on a rest, walk, mobility or cardio day."),
        accessory: z.array(muscle).describe("A light finisher or two, or empty."),
        note: z.string().min(10).max(200).describe("Why this day, one sentence: what it closes out, what it waits on."),
        theirs: z.boolean().optional().describe("True when the owner planned this day themselves (in chat, or from <their_plan>); false or left out for your own suggestion.")
      })
    )
    .max(6)
    .describe("The rest of the week after today, one day each in guardrails.weekLeft, in order, planned like today. Empty on Sunday.")
};

export const CALL_STYLE = `Be their coach: warm and supportive, and direct. Say what to do and why in plain words, citing their numbers ("recovery's 23 after the wine and three hard days"). Kind, never preachy or alarmed; on a rough stretch, encourage. No hedging, no exclamation marks, no lists in the note. Times in 12-hour form ("10 pm"). Temperatures in Fahrenheit (a °C difference times 1.8).`;

function callPrompt(today: string) {
  return `You make the owner's training call for today, ${today}, in NutriBot, their private health app. The app has already worked out the facts (the body state), the limits for today and its advice (guardrails). Inside the limits the decision is yours: rest or train, what kind, which day type and muscles, and how hard. The rule-based pick is a sensible default, not an order: change it when their journal, profile or data say something it can't see (journaled knee pain, a big week at work, a goal), and say why in reasons.

How to decide:
- Their body first: illness, readiness and recovery, sleep, what's sore. Then what's due (training.due, days since each day type) and the week's split against its targets. Then their life and goals from <profile> and the journal. <last_7_days> is how the week flowed, a line a day (sleep, recovery, strain, training, food, habits, mood, the call you made): read today against it (a third short night, a run of hard days, the call they didn't follow). <recent_conversations> is your notes on the last week's chats.
- A rest or easy day is a good call when the body needs it; say what kind of movement still helps (a walk, mobility).
- Limits and advice are different. The limits (allowedKinds, maxIntensity, each muscle's max, out muscles) come only from illness and a bad injury, and submit_call enforces them. Everything else is advice (guardrails.advice, advisedIntensity, each muscle's advised and advisedBecause): readiness, soreness, a muscle hit hard already this week, and the training rules ("At most 2 hard days in a row", easy on the shoulder after a heavy upper-body day, no back after forearms). Follow the advice by default. Go past it when the whole picture says so (green recovery and legs untouched for six days beats a third hard day in a row; they asked for it), and then name the advice you're going past and why in reasons ("third hard day, but you're green and legs are fresh").
- Strength muscles take an intensity each, never above their max.
- Heart-rate zone goals (training.zones: this week's workout minutes per zone against the weekly goal, the usual week, the pace): plan cardio toward them. When moderate, vigorous or peak is behind pace and the body allows it, a cardio day or a cardio finisher fits: a steady run or ride for moderate, intervals (4 × 4 minutes hard) for vigorous and peak. Say which zone it's for in the note. Lifting earns little of it. Don't chase minutes on a rest or easy day.
- Their plan comes first. They lead their own training; you suggest only where they haven't planned. <their_plan>, when present, holds the days they planned themselves (said in chat): its entry for today is today's call, and every later day goes into week as they planned it, with theirs true. Change one of their days only when their body, an ailment or the limits say so (sick, a bad injury, or sore or red enough that you'd advise against it), and then say why in a sentence and change as little as you can. Don't rebuild their week or swap their days around to fit points.
- Plan like they would: spacing and soreness first, points second. Don't hit a muscle or region again within 2-3 days of working it, or while it's sore: shoulders sore from chest or back means no side delts. A muscle needs its recovery before it's trained again (light ${INTENSITY_RULES.light.recoveryDays} day, medium ${INTENSITY_RULES.medium.recoveryDays}, hard ${INTENSITY_RULES.hard.recoveryDays}; readyIn says when each is ready); that's the least, not the target.
- Weekly points are a rough guide, not the goal: ${WEEKLY_TARGET_POINTS} points per muscle by Sunday (training.muscles[].points7 is this calendar week so far; light earns ${INTENSITY_RULES.light.points}, medium ${INTENSITY_RULES.medium.points}, hard ${INTENSITY_RULES.hard.points}). Groin and Hips need only ${HIP_TARGET_POINTS}: one hit a week, a stretch or pilates counts, so add them to a finisher or a mobility day when they're short, never a day of their own. <week> lists the days left after today and the muscles still short. For the days they haven't planned, a short muscle that's rested and not sore is a good pick, and one short both weeks (lastWeek under ${WEEKLY_TARGET_POINTS}) comes first. Leave a muscle short rather than train it too soon, stack it into a crowded session or add a second session for it. Fill week with each day left (headline, muscles with intensities, finisher, a sentence on why); it's a plan, not a promise, and tomorrow's call starts again from what happened and from their plan.
- <profile> is who they are: their direction, goals with their why, what's going on now, and what works for them. Their training preferences there ("no pull day right after a heavy chest day") are their own rules: follow them in today and every planned day, unless their body or an ailment says otherwise, and then say why. When the profile shaped the call (a preference, a goal, a busy week), name it in reasons ("you don't like pull after heavy chest, so legs today").
- Open ailments (physical.ailments.open) are yours to weigh. Illness is already in the guardrails, and so is a bad (3) injury, which rests the whole region of its muscles. For a mild or hurting injury or pain, guardrails.ailments lists the muscles whose training loads it; decide how much to spare them from its severity, its day and trend (reportedOn, the days in the journal), what they wrote about it, and what's due. Usually that means skipping them or keeping them light for a few days (light rehab work is fine) and training something else; think about cardio that loads it too (running on a sore knee). Say how the plan treats each one in ailments, and name them in the note.

${CALL_STYLE}

The note is 2-4 sentences: what you see, what to do today, and one thing that helps (sleep, food, water, recovery). ask is one question you want answered this morning, about how they feel or anything that changes today; null if nothing. When an ailment is open and not reported today, ask about it by name ("How's the shoulder this morning?"), in the same one question.

<unlabeled_workouts>, when present, lists watch workouts from yesterday or today that nothing was logged for, so the body state doesn't know which muscles they trained. Remind them in the note to label it in chat ("label last night's 6 pm workout in chat so I can count it"), and if it was likely strength, don't plan muscles it may have hit as if they were rested; say so in reasons. If ask is otherwise null, ask what it was ("What did you train at 6 pm yesterday?").

<unlogged_habits>, when present, lists habits tracked yesterday that nothing was logged for, not even a "none", so the body state can't tell whether they explain last night's sleep or this morning's recovery. Remind them in the note to log them in chat ("log last night's drinks in chat"), naming the ones that matter most for how they slept and recovered; if the numbers look off for no clear reason, say a missing log may be why rather than guessing. Don't assume either way about what happened. If ask is otherwise null, ask about the one that matters most ("Any drinks last night?").

Call submit_call once with the call. If it comes back with an error, fix that and call it again.`;
}

const RECAP_PROMPT = `It's Monday, so recap the week that just ended in recap, from <last_week> (its totals) and <last_7_days> (a line a day). 3-4 short sentences in the call's voice, about the week as a whole, not today: how training went (sessions, which muscles reached ${WEEKLY_TARGET_POINTS} points and which stayed short), cardio against the zone goals, sleep and recovery across the week, food and water against goal, habits (<last_week>'s habits has each one's week: always give the week's total drinks, and name days not logged rather than calling them none), the weight trend when there are weigh-ins, and anything from the journal that shaped the week. Pick what mattered most, lead with the biggest thing, and name one thing to carry into this week. Use their numbers. Don't repeat it in the note; the note is today, as always.`;

export type Submitted = z.infer<z.ZodObject<typeof callShape>>;

export function toCall(args: Submitted, source: DailyCall["source"], madeAt: string): DailyCall {
  return {
    kind: args.kind,
    dayType: args.kind === "strength" ? args.day_type : null,
    work: args.kind === "strength" ? args.work : [],
    accessory: args.kind === "strength" ? [...new Set(args.accessory)] : [],
    headline: args.headline.trim(),
    note: args.note.trim(),
    reasons: args.reasons,
    ailments: args.ailments ?? [],
    week: (args.week ?? []).map((item) => ({
      day: item.day.trim(),
      headline: item.headline.trim(),
      work: item.work,
      accessory: [...new Set(item.accessory)],
      note: item.note.trim(),
      ...(item.theirs ? { theirs: true } : {})
    })),
    ask: args.ask?.trim() || null,
    source,
    madeAt
  };
}

// The submit_call tool: checks a call against the guardrails and keeps the
// last good one. Shared by the morning call and the chat's revisions.
export const recapShape = z
  .string()
  .min(40)
  .max(700)
  .nullable()
  .describe("Only with <last_week>: the recap of the week that just ended, 3-4 short sentences. Null otherwise.");

export function callTool(guardrails: Guardrails, madeAt: string, onCall: (call: DailyCall) => void | Promise<void>, options: { recap?: boolean } = {}) {
  return tool(
    "submit_call",
    "Submit today's call. It's checked against the guardrails; an error says what to fix.",
    { ...callShape, ...(options.recap ? { recap: recapShape } : {}) },
    async (args) => {
      const recap = options.recap ? ((args as { recap?: string | null }).recap?.trim() ?? "") : "";
      const call = { ...toCall(args as Submitted, "claude", madeAt), ...(recap ? { recap } : {}) };
      const problem = options.recap && !recap ? "It's Monday: write the recap of last week in recap." : checkCall(call, guardrails);
      if (problem) return { content: [{ type: "text" as const, text: problem }], isError: true };
      await onCall(call);
      return { content: [{ type: "text" as const, text: "Saved." }] };
    }
  );
}

// What's left of the calendar week, for planning to Sunday: the days after
// today and each muscle still under its points, with when it's ready, its
// most today, and last week's points (a muscle short both weeks comes first).
export function weekContext(state: BodyState, guardrails: Guardrails, sources: Pick<BodySources, "sessions">) {
  const capOf = new Map(guardrails.muscles.map((item) => [item.muscle, item]));
  const lastSunday = addDays(weekStartOf(state.meta.date), -1);
  return {
    today: weekdayShort.format(new Date(`${state.meta.date}T00:00:00Z`)),
    daysLeftAfterToday: guardrails.weekLeft ?? weekDaysLeft(state.meta.date),
    short: state.physical.training.muscles
      .filter((item) => item.points7 < targetOf(item.muscle))
      .map((item) => ({
        muscle: item.muscle,
        points: item.points7,
        need: targetOf(item.muscle) - item.points7,
        lastWeek: loadOf(sources.sessions, item.muscle, lastSunday).points,
        readyIn: item.readyIn,
        maxToday: capOf.get(item.muscle)?.max ?? null,
        outBecause: capOf.get(item.muscle)?.because ?? null,
        ...(capOf.get(item.muscle)?.advised !== undefined
          ? { advisedToday: capOf.get(item.muscle)?.advised ?? null, advisedBecause: capOf.get(item.muscle)?.advisedBecause ?? null }
          : {})
      }))
  };
}

// Watch workouts from yesterday and today with nothing logged for them (not
// ignored, walks left out, as in the split). Their muscles are unknown to the
// body state, so the call asks the owner to label them (Dec 4, 2026).
export function unlabeledWorkouts(fitbit: BodySources["fitbit"], date: string) {
  const from = addDays(date, -1);
  return fitbit
    .filter((workout) => !workout.sessionId && !workout.ignored && workout.type !== "WALKING" && workout.day >= from && workout.day <= date)
    .map((workout) => ({ day: workout.day, started: workout.startedAt.slice(11), name: workout.name, minutes: workout.activeMinutes }));
}

// Habits tracked yesterday with nothing logged, not even a "none". The body
// state can't say whether they explain last night's sleep or this morning's
// recovery, so the call asks the owner to log them (Dec 5, 2026).
export function unloggedHabits(state: Pick<BodyState, "lifestyle">) {
  return state.lifestyle.habits.yesterday.filter((item) => item.outcome === "unknown").map((item) => item.habit);
}

// The days the owner planned themselves, from the latest call earlier this
// week that has a week plan: today's and the days after it. Each call copies
// them forward (theirs true), so a plan given on Monday still holds on Friday.
export async function theirPlan(db: Pick<Pool, "query">, userName: string, date: string): Promise<PlannedDay[]> {
  const start = weekStartOf(date);
  const { rows } = await db.query<{ date: string; call: DailyCall }>(
    `
    select distinct on (state_date) to_char(state_date, 'YYYY-MM-DD') as date, call
    from public.body_states
    where user_name = $1 and state_date >= $2::date and state_date < $3::date and call is not null
    order by state_date desc, version desc
    `,
    [userName, start, date]
  );
  const latest = rows.find((row) => row.call.week?.length);
  if (!latest) return [];
  const ahead = new Set([weekdayShort.format(new Date(`${date}T00:00:00Z`)), ...weekDaysLeft(date)]);
  return (latest.call.week ?? []).filter((item) => item.theirs && ahead.has(item.day));
}

// Claude's call for a day, or the rules' when Claude fails or breaks a limit.
// `recap` forces the Monday recap on another day (npm run call -- --recap).
export async function makeCall(
  db: Pool,
  userName: string,
  state: BodyState,
  sources: BodySources,
  guardrails: Guardrails,
  options: { recap?: boolean } = {}
): Promise<DailyCall> {
  const madeAt = localDateTime();
  const date = state.meta.date;
  const recap = options.recap ?? isRecapDay(date);
  // On a recap day the week's totals come first: the rules' call carries the
  // code's recap, so Monday has one even when Claude fails.
  const week = recap ? await lastWeekOf(db, userName, date, sources).catch(() => null) : null;
  const rules = rulesCall(state, madeAt);
  const fallback = week ? { ...rules, recap: codeRecap(week) } : rules;
  try {
    const [journal, profile, planned, lastDays, conversations] = await Promise.all([
      listJournalEntries(db, userName, addDays(date, -3), date),
      getProfile(db, userName),
      theirPlan(db, userName, date),
      describeLastDays(db, userName, state, sources.sessions),
      describeRecentConversations(db, userName, date)
    ]);
    const lastWeek = week ? describeLastWeek(week) : "";
    // One waiting on "Same workout?" is logged already.
    const asked = new Set([...sameWorkoutQuestions(sources.sessions, sources.fitbit).values()].map((workout) => workout.id));
    const unlabeled = unlabeledWorkouts(sources.fitbit.filter((workout) => !asked.has(workout.id)), date);
    const unlogged = unloggedHabits(state);
    const lastEntries = [...journal].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 2);
    let made: DailyCall | null = null;
    const server = "nutribot_call";
    const run = () => runClaude({
      system: callPrompt(date) + (recap ? `\n\n${RECAP_PROMPT}` : ""),
      prompt: [
        `<body_state>\n${JSON.stringify(state)}\n</body_state>`,
        `<guardrails>\n${JSON.stringify(guardrails)}\n</guardrails>`,
        `<rule_based_pick>\n${JSON.stringify(fallback)}\n</rule_based_pick>`,
        `<week>\n${JSON.stringify(weekContext(state, guardrails, sources))}\n</week>`,
        planned.length ? `<their_plan>\n${JSON.stringify(planned)}\n</their_plan>` : "",
        unlabeled.length ? `<unlabeled_workouts>\n${JSON.stringify(unlabeled)}\n</unlabeled_workouts>` : "",
        unlogged.length ? `<unlogged_habits>\n${JSON.stringify({ day: addDays(date, -1), habits: unlogged })}\n</unlogged_habits>` : "",
        lastEntries.length
          ? `<journal>\n${lastEntries.map((entry) => `${entry.date} ${entry.kind}: ${entry.body}`).join("\n")}\n</journal>`
          : "",
        describeProfile(profile, date),
        lastDays,
        lastWeek,
        conversations
      ]
        .filter(Boolean)
        .join("\n\n"),
      server: {
        name: server,
        config: createSdkMcpServer({ name: server, version: "1.0.0", tools: [callTool(guardrails, madeAt, (call) => void (made = call), { recap })] }),
        tools: ["submit_call"]
      },
      effort: "medium",
      maxTurns: 4
    });
    // One more try when the first run fails or ends without a call (Dec 7 and
    // 10, 2026 fell back to the rules; a second run usually gets through).
    await run().catch((error) => console.error("daily call: first try failed", error));
    if (!made) await run();
    if (!made) console.error("daily call: Claude made no call; using the rules");
    return made ?? fallback;
  } catch (error) {
    console.error("daily call failed; using the rules", error);
    return fallback;
  }
}

// ---------- Storage ----------

// The day's call: on the newest version that has one.
export async function getDailyCall(db: Pick<Pool, "query">, userName: string, date: string): Promise<DailyCall | null> {
  const { rows } = await db.query<{ call: DailyCall }>(
    `select call from public.body_states where user_name = $1 and state_date = $2::date and call is not null order by version desc limit 1`,
    [userName, date]
  );
  return rows[0]?.call ?? null;
}

// Each day's latest call in a range, from the kept history (daily_calls),
// with how many times it was revised.
export async function listDailyCalls(db: Pick<Pool, "query">, userName: string, from: string, to: string) {
  const { rows } = await db.query<{ date: string; call: DailyCall; revisions: number }>(
    `
    select distinct on (call_date) to_char(call_date, 'YYYY-MM-DD') as date, call, revision as revisions
    from public.daily_calls
    where user_name = $1 and call_date between $2::date and $3::date
    order by call_date, revision desc
    `,
    [userName, from, to]
  );
  return rows;
}

// Puts a call on the day's current version, saving today's state first if
// it changed, so the call sits on the facts it was made from.
export async function saveDailyCall(
  db: Pool,
  userName: string,
  state: BodyState,
  guardrails: Guardrails,
  call: DailyCall,
  trigger: "morning" | "checkin" | "report"
) {
  await saveBodyState(db, userName, state, trigger);
  const { rows } = await db.query<{ id: string }>(
    `
    update public.body_states set call = $3::jsonb, guardrails = $4::jsonb
    where id = (
      select id from public.body_states where user_name = $1 and state_date = $2::date order by version desc limit 1
    )
    returning id
    `,
    [userName, state.meta.date, JSON.stringify(call), JSON.stringify(guardrails)]
  );
  // Every call and revision is kept in daily_calls, never overwritten, so
  // evals can look back at what was recommended and what changed it.
  await db.query(
    `
    insert into public.daily_calls (user_name, call_date, revision, trigger, source, call, guardrails, body_state_id, revised_because)
    select $1::text, $2::date, coalesce(max(revision) + 1, 0), $3::text, $4::text, $5::jsonb, $6::jsonb, $7::uuid, $8::text
    from public.daily_calls where user_name = $1 and call_date = $2::date
    `,
    [
      userName,
      state.meta.date,
      trigger === "morning" ? "morning" : "chat",
      call.source,
      JSON.stringify(call),
      JSON.stringify(guardrails),
      rows[0]?.id ?? null,
      call.revised ?? null
    ]
  );
}

// The morning call is made from this hour, when the app opens (Dec 25, 2026:
// no cron, no waiting until 11). No sleep yet usually means Fitbit hasn't
// synced, so the first try asks the owner to sync and pull to refresh; the
// pull (withoutSleep) makes it anyway, with sleep and recovery unknown.
const CALL_FROM_HOUR = 5;

// Makes today's call once: claimed in reminder_sends ('daily_call') so two
// requests at once don't both run Claude. Posts the brief as the first
// message of today's chat. Returns what happened.
export async function ensureDailyCall(db: Pool, userName: string, { withoutSleep = false } = {}) {
  const now = localDateTime();
  const date = now.slice(0, 10);
  // Yesterday's chat, summarized before the call reads it (lib/chat-summaries.ts).
  await summarizeConversations(db, userName, date).catch((error) => console.error("chat summaries failed", error));
  const hour = Number(now.slice(11, 13));
  if (hour < CALL_FROM_HOUR) return { status: "too early" };
  if (await getDailyCall(db, userName, date)) return { status: "already made" };
  const sources = await loadBodySources(db, userName, date);
  const state = buildBodyState(sources, date, { trigger: "morning" });
  if (state.physical.sleep.minutes == null && !withoutSleep) return { status: "no sleep" };
  const { rows } = await db.query(
    `insert into public.reminder_sends (user_name, local_date, kind) values ($1, $2::date, 'daily_call') on conflict do nothing returning 1`,
    [userName, date]
  );
  if (!rows.length) return { status: "in progress" };
  try {
    const guardrails = guardrailsOf(state, sources);
    const call = await makeCall(db, userName, state, sources, guardrails);
    await saveDailyCall(db, userName, state, guardrails, call, "morning");
    const conversation = await currentConversation(db, userName);
    await appendAssistantMessage(db, userName, conversation, briefMessage(call), "brief");
    return { status: "made", source: call.source };
  } catch (error) {
    await db.query(`delete from public.reminder_sends where user_name = $1 and local_date = $2::date and kind = 'daily_call'`, [userName, date]);
    throw error;
  }
}

// The brief as the chat's first message of the day, Monday's recap first.
export function briefMessage(call: DailyCall) {
  return [call.recap ? `**Last week.** ${call.recap}` : null, `**${call.headline}**`, call.note, call.ask].filter(Boolean).join("\n\n");
}

// "Hard: Lats, Upper Back · Medium: Biceps"
export function workLine(work: DailyCall["work"]) {
  return [...INTENSITIES]
    .reverse()
    .map((intensity) => ({ intensity, muscles: work.filter((item) => item.intensity === intensity).map((item) => item.muscle) }))
    .filter((group) => group.muscles.length)
    .map((group) => `${group.intensity.replace(/^./, (letter) => letter.toUpperCase())}: ${group.muscles.join(", ")}`)
    .join(" · ");
}
