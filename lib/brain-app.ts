// The chat's knowledge of the app it is part of (Dec 13, 2026): a map of what
// runs on its own in the prompt, get_app_status for what actually ran on a
// day, and get_app_docs to read the app's own design docs (docs/*.md, shipped
// with /api/brain). The owner asked why the check-ins never came and the chat
// said it couldn't see anything that schedules them; it should know its own
// workings and be able to go and check.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import type { Pool } from "pg";
import { z } from "zod";
import { localDateTime } from "./dates";
import { MID_CHAT_MINUTES } from "./nudges";
import { NUDGE_LAST_HOUR, NUDGES_PER_DAY, formatHour, nudgeHours, sendKey } from "./reminder-rules";
import { listReminders } from "./reminders";

export const APP_TOOLS = ["get_app_status", "get_app_docs"];

export const APP_PROMPT = `## The app, and you in it
You're part of the app, and some of it runs on its own. A map:
- The morning call and brief: made once a day after last night's sleep syncs (from 5 am; by 11 am without sleep), by the morning sync or when they open the app, whichever comes first. You write it; when you fail, a rule-based call stands in (source "rules"). Mondays add a recap of last week. It's posted as the day's first chat message.
- Check-ins: up to ${NUDGES_PER_DAY} a day at random hours from the check-in reminder's hour through ${formatHour(NUDGE_LAST_HOUR)}, at least 3 hours apart, written by you from their journal, profile and how they answered earlier check-ins, and pushed to their phone. One due while they've written in the last ${MID_CHAT_MINUTES} minutes waits and is retried each hour; you may also decide nothing is worth asking and skip it.
- The wind-down: weeknights before workdays (Sunday-Thursday) in the 8 pm hour, written by you.
- Reminders: theirs to set on the Habits tab (Reminders), each in its local hour, sent as a push; the hourly job fires anywhere within the hour.
- Watch data: a full sync each morning and several light ones a day, plus a light one when they open the app.
- Your notes on yesterday's chats (<recent_conversations>) are written each morning before the call.
This list is only what runs on its own, not what the app can do. For that you can look at yourself and the app: get_app_map is every screen, button and tool you have, made from the app's own code; get_app_code reads that code, for how something is worked out or anything with no button (a calculation, a gesture). When they ask what you or the app can do, where something is, or for something you'd say no to, call get_app_map before you answer. Never say something isn't there, can't be done, or needs building from memory, from what you said earlier, or because the docs don't mention it: the code decides. When they say the app has a feature and you can't find it, say you couldn't find it, not that it doesn't exist.
When they ask how something is meant to work, or why something happened or didn't (a check-in that never came, a call that looks off, data that seems stale), call get_app_status for what actually ran on a day, and get_app_docs for the design and the reasons behind it (its search needs every word to match, so try one or two plain words). Answer in their words, by screen and button name: no file, function or tool names. Say plainly what you found, with times. If something looks broken, say so and offer a bug report (draft_feedback). If they want it to work differently, say what they can change themselves (Habits tab, Reminders) and what needs a change to the app (feedback).`;

// The design docs the chat may read, and what each covers.
const DOCS: Record<string, string> = {
  "brain.md": "the chat: its prompt, tools, drafts, how it runs",
  "body-state.md": "the daily body state, the morning call and brief, the Monday recap",
  "journal-habits-plan.md": "journal, habits, reminders, check-ins and the wind-down",
  "chat-redesign-plan.md": "the profile, how it's kept current, the morning brief, dreaming",
  "illness.md": "spotting illness from the watch",
  "ailments.md": "ailments: illness, injury and pain logged through chat",
  "scores.md": "sleep, recovery and strain scores",
  "exercises.md": "lifts, top sets and exercise goals",
  "training-plan.md": "the Training tab",
  "workout-dedupe.md": "folding duplicate watch workouts",
  "decisions.md": "decisions the owner made about the app, newest first"
};
const DOC_NAMES = Object.keys(DOCS) as [string, ...string[]];
const MAX_DOC_CHARS = 12_000;

type Section = { doc: string; heading: string; body: string };

function sectionsOf(doc: string): Section[] {
  let text: string;
  try {
    text = readFileSync(join(process.cwd(), "docs", doc), "utf8");
  } catch {
    return [];
  }
  const sections: Section[] = [];
  let current: Section = { doc, heading: "(top)", body: "" };
  for (const line of text.split("\n")) {
    if (/^#{1,3} /.test(line)) {
      if (current.body.trim()) sections.push(current);
      current = { doc, heading: line.replace(/^#+ /, ""), body: "" };
    } else current.body += `${line}\n`;
  }
  if (current.body.trim()) sections.push(current);
  return sections;
}

// Sections matching every word of the search, best first.
export function searchDocs(search: string, docs: string[] = DOC_NAMES): Section[] {
  const words = search.toLowerCase().split(/\s+/).filter((word) => word.length > 2);
  if (!words.length) return [];
  return docs
    .flatMap(sectionsOf)
    .map((section) => {
      const haystack = `${section.heading}\n${section.body}`.toLowerCase();
      const hits = words.map((word) => haystack.split(word).length - 1);
      const inHeading = words.filter((word) => section.heading.toLowerCase().includes(word)).length;
      return { section, score: hits.every((count) => count > 0) ? hits.reduce((a, b) => a + b, 0) + inHeading * 5 : 0 };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.section);
}

function clip(sections: Section[]) {
  let used = 0;
  const out: string[] = [];
  for (const section of sections) {
    const block = `### ${section.doc} › ${section.heading}\n${section.body.trim()}`;
    if (used + block.length > MAX_DOC_CHARS) {
      if (!out.length) out.push(block.slice(0, MAX_DOC_CHARS));
      break;
    }
    out.push(block);
    used += block.length;
  }
  return out.join("\n\n");
}

const hhmm = (at: Date) => localDateTime(at).slice(11);

// What ran on a day: the morning call, check-ins, the wind-down and other
// reminders, messages Claude started, recent syncs.
export async function appStatus(db: Pool, userName: string, date: string) {
  const timeZone = process.env.APP_TIME_ZONE || "America/New_York";
  const now = localDateTime();
  const today = now.slice(0, 10);
  const hour = Number(now.slice(11, 13));
  const [reminders, { rows: sends }, { rows: started }, { rows: calls }, { rows: syncs }, { rows: devices }, { rows: lastChat }] = await Promise.all([
    listReminders(db, userName),
    db.query<{ kind: string; sent_at: Date; outcome: string | null }>(
      `select kind, sent_at, outcome from public.reminder_sends where user_name = $1 and local_date = $2::date`,
      [userName, date]
    ),
    db.query<{ kind: string; created_at: Date; content: string }>(
      `select kind, created_at, content from public.chat_messages where user_name = $1 and kind is not null and (created_at at time zone $3)::date = $2::date order by created_at`,
      [userName, date, timeZone]
    ),
    db.query<{ revision: number; trigger: string; source: string; created_at: Date; headline: string | null; recap: boolean; revised: string | null }>(
      `select revision, trigger, source, created_at, call->>'headline' as headline, coalesce(call->>'recap', '') <> '' as recap, revised_because as revised
       from public.daily_calls where user_name = $1 and call_date = $2::date order by revision`,
      [userName, date]
    ),
    db.query<{ scope: string; trigger: string; status: string; started_at: Date; records: number | null; failed_types: string[]; error: string | null }>(
      `select scope, trigger, status, started_at, records, failed_types, left(error, 200) as error from public.health_sync_runs
       where user_name = $1 and started_at < ($2::date + 1)::timestamp at time zone $3 order by started_at desc limit 6`,
      [userName, date, timeZone]
    ),
    db.query(`select 1 from public.push_subscriptions where user_name = $1`, [userName]),
    db.query<{ created_at: Date }>(
      `select created_at from public.chat_messages where user_name = $1 and role = 'user' and (created_at at time zone $3)::date = $2::date order by created_at`,
      [userName, date, timeZone]
    )
  ]);
  const sentAt = new Map(sends.map((row) => [row.kind, row.sent_at]));
  const outcomeOf = new Map(sends.map((row) => [row.kind, row.outcome]));
  const theirTimes = lastChat.map((row) => row.created_at.getTime());
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const checkins = started.filter((row) => row.kind === "checkin");

  const checkInReminders = reminders
    .filter((reminder) => reminder.kind === "nudge")
    .map((reminder) => {
      const onDay = !reminder.days || reminder.days.includes(weekday);
      const hours = reminder.enabled && onDay ? nudgeHours(reminder, date) : [];
      return {
        from: formatHour(reminder.hour),
        enabled: reminder.enabled,
        on_this_day: onDay,
        dismissed_this_day: reminder.skipDate === date,
        times: hours.map((slot, index) => {
          const claimed = sentAt.get(sendKey(reminder, slot));
          const next = hours[index + 1] ?? NUDGE_LAST_HOUR + 1;
          if (claimed) {
            const message = checkins.find((row) => row.created_at >= claimed && row.created_at.getTime() - claimed.getTime() < 10 * 60_000);
            if (message) return { hour: formatHour(slot), status: "sent", at: hhmm(message.created_at), message: message.content };
            const outcome = outcomeOf.get(sendKey(reminder, slot));
            if (outcome) return { hour: formatHour(slot), status: `went off at ${hhmm(claimed)}, nothing posted: ${outcome}` };
            // Before Dec 13, 2026 a check-in within 2 hours of their last
            // message was dropped for the day, and outcomes weren't recorded.
            const chatted = theirTimes.some((at) => at <= claimed.getTime() && claimed.getTime() - at < 120 * 60_000);
            return chatted && date < "2026-12-14"
              ? { hour: formatHour(slot), status: `went off at ${hhmm(claimed)} and was dropped: they'd written within the last 2 hours, which until Dec 13 cancelled a check-in for the day (now it waits and retries)` }
              : { hour: formatHour(slot), status: `went off at ${hhmm(claimed)}, nothing posted: you judged nothing worth asking, or writing it failed (not recorded which before Dec 13)` };
          }
          const passed = date < today || (date === today && hour >= next);
          if (passed) {
            return {
              hour: formatHour(slot),
              status: `never went out: each hourly try from ${formatHour(slot)} until ${formatHour(next)} found them mid-chat (written in the last ${MID_CHAT_MINUTES} min), or the hourly job didn't run`
            };
          }
          return { hour: formatHour(slot), status: date === today && hour >= slot ? "due now: waiting for them to finish chatting, retried hourly" : "scheduled" };
        })
      };
    });

  return {
    date,
    now,
    morning_call: calls.length
      ? calls.map((call) => ({
          revision: call.revision,
          made_by: call.trigger === "morning" ? "morning" : "chat revision",
          written_by: call.source === "claude" ? "you (Claude)" : "the rules (Claude failed or broke a limit)",
          at: hhmm(call.created_at),
          headline: call.headline,
          has_recap: call.recap,
          revised_because: call.revised
        }))
      : "none made for this day",
    check_ins: checkInReminders.length ? checkInReminders : "no check-in reminder is set up (Habits tab, Reminders)",
    other_reminders: reminders
      .filter((reminder) => reminder.kind !== "nudge")
      .map((reminder) => ({
        kind: reminder.kind,
        habit: reminder.habitName,
        hour: formatHour(reminder.hour),
        days: reminder.days,
        enabled: reminder.enabled,
        on_this_day: !reminder.days || reminder.days.includes(weekday),
        outcome: outcomeOf.get(reminder.id) ?? undefined,
        went_off: sentAt.has(reminder.id) ? hhmm(sentAt.get(reminder.id)!) : null
      })),
    messages_you_started: started.map((row) => ({ kind: row.kind, at: hhmm(row.created_at), text: row.content.slice(0, 160) })),
    their_messages: lastChat.length ? { count: lastChat.length, times: lastChat.map((row) => hhmm(row.created_at)) } : "none",
    phones_set_up_for_push: devices.length,
    recent_watch_syncs: syncs.map((sync) => ({
      at: localDateTime(sync.started_at).replace("T", " "),
      scope: sync.scope,
      trigger: sync.trigger,
      status: sync.status,
      records: sync.records,
      failed_types: sync.failed_types.length ? sync.failed_types : undefined,
      error: sync.error ?? undefined
    }))
  };
}

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }] };
}

export function appTools(context: { db: Pool; userName: string; today: string }) {
  const { db, userName, today } = context;

  const getStatus = tool(
    "get_app_status",
    "What the app actually did on a day: the morning call (who wrote it, when, whether it had the Monday recap), each check-in's time and whether it went out, waited or was skipped, the wind-down and other reminders, the messages you started, their message times, and recent watch syncs.",
    { date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("YYYY-MM-DD; today when left out.") },
    async (args) => text(await appStatus(db, userName, args.date ?? today)),
    { annotations: { readOnlyHint: true } }
  );

  const getDocs = tool(
    "get_app_docs",
    `Read the app's own design docs, to learn how a part works. With search ("check-ins wait", "monday recap", "illness alert"), returns the matching sections, best first; add doc to search one. With neither, lists the docs and their headings. Docs: ${DOC_NAMES.map((name) => `${name} (${DOCS[name]})`).join("; ")}.`,
    { search: z.string().optional(), doc: z.enum(DOC_NAMES).optional() },
    async (args) => {
      if (args.search) {
        const found = searchDocs(args.search, args.doc ? [args.doc] : DOC_NAMES);
        return text(found.length ? clip(found) : `Nothing matches "${args.search}". Try other words, or call with no search for the headings.`);
      }
      const docs = args.doc ? [args.doc] : DOC_NAMES;
      return text(docs.map((doc) => `${doc}: ${DOCS[doc]}\n${sectionsOf(doc).map((section) => `  - ${section.heading}`).join("\n")}`).join("\n\n"));
    },
    { annotations: { readOnlyHint: true } }
  );

  return [getStatus, getDocs];
}
