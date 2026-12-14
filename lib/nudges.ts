// Messages Claude starts (Dec 10, 2026): the weeknight wind-down and
// check-ins through the day. Each is a reminder row the owner controls on the
// Habits tab (kinds winddown and nudge, lib/reminder-rules.ts); when one is
// due, Claude writes it from the day's picture, their journal and profile, and
// it lands in the chat and as a push. Claude decides whether a check-in is
// worth sending; code only checks it answered.
//
// Check-ins learn (Dec 13, 2026): each one sees the last two weeks of
// check-ins and the owner's answers, and steers by them. What the owner says
// back flows into the profile through the chat (draft_profile, PROFILE_PROMPT
// in lib/profile.ts), which every later check-in starts from.
import type { Pool } from "pg";
import { runClaude } from "./claude-brain";
import { addDays, localDateTime } from "./dates";
import { listHabitLogs, listHabits, trackedOn } from "./habits";
import { listJournalEntries } from "./journal";
import { appendAssistantMessage, currentConversation, listMessages } from "./chat";
import { getProfile } from "./profile";
import { describeProfile } from "./profile-core";
import { describeRecentConversations } from "./chat-summaries";
import { buildBodyState } from "./body-state/build";
import { getDailyCall } from "./body-state/call";
import { loadBodySources } from "./body-state/load";

export type NudgeKind = "winddown" | "nudge";

// A check-in holds off (and is retried next hour) while they're mid-chat:
// they've written in the last this-many minutes.
export const MID_CHAT_MINUTES = 30;
// How far back a check-in looks at earlier ones and the answers they got.
const LOOKBACK_DAYS = 14;
const MAX_LENGTH = 500;
const SKIP = "SKIP";

export const WIND_DOWN_FALLBACK = "Time to start winding down for bed.";

const VOICE = `You are NutriBot, the owner's coach and companion in a private health app only they use. You know them: <profile> is who they are and what they're working toward, in sections addressed to them. Write the way a friend who coaches them would text: warm, direct, plain words, short sentences. No greeting (not even "Hey"), no sign-off, no emoji, no lists or markdown, no lecturing. Times in 12-hour form (10:15 pm). Use their data when it makes the point ("recovery's at 31 after two short nights"), never as a report. Never say how long they've been off something or how many days clean, nights in a row or weeks in, whatever <profile>, <journal> or your notes say: those go stale, and a wrong count about a goal they're fighting for (quitting nicotine, cutting drinks) does real harm. Talk about the effort and today instead ("how are the urges tonight?"), and say "lately" for a pattern. Reply with only the message.`;

const WIND_DOWN = `It's a weeknight, around bedtime minus an hour or two. Write tonight's wind-down nudge, 1-3 sentences: a reminder to start winding down and why it matters to them, from their own goals in <profile>. Make today the reason when it is one: if they're run down (low recovery, short or poor sleep last night, sick or hurting, a hard training day, a rough day in their journal, drinks), say so plainly and tie it to tonight. When things look fine, keep it light. If an evening habit they're building (reading, say) went undone or unlogged last night in <body_state>'s habits, remind them of it tonight by name; that can be the suggestion. Otherwise at most one small concrete suggestion (screens away, a time to be in bed). Don't repeat what <today_chat> already said tonight.`;

const CHECK_IN = `Write an unprompted check-in to send them now, 1-2 sentences ending in one real question. Pick one thing going on with them that a friend would ask about: something from their journal (a stressor, an event, a plan, how they were feeling), an open illness or injury, a rough night, a goal they're chasing this week, how something they mentioned turned out. Be specific to it; never a generic "how's your day?". Don't ask about something they've already answered today in <today_chat>.

Learn from <past_check_ins>, your own earlier check-ins and how they answered. Lean toward the kinds of things they opened up about, and away from ones they brushed off, ignored or pushed back on. Follow up on what they told you when there's news to ask about, rather than asking the same thing again. Vary what you ask about through the day. When <profile>'s What works says how they want check-ins, follow it. A section marked "check-in due" is a good thing to ask about once ("Is the raise still the big thing this week?").

Their logging is not the point of a check-in. Only when they've fallen well behind (<logging> shows nothing eaten logged late in the day, or yesterday's habits still unmarked past midday) may you mention it, once, lightly, at most once a day (check <today_chat> and <past_check_ins>), and only if it's the best thing to ask about now. Otherwise leave logs alone.

If nothing is worth checking in about right now, reply with exactly ${SKIP}.`;

// Their last two weeks of check-ins, each with the answer it got (the next
// message in that chat, when it was theirs, within a few hours).
async function pastCheckIns(db: Pool, userName: string) {
  const { rows } = await db.query<{ at: Date; content: string; reply: string | null }>(
    `
    select m.created_at as at, m.content, (
      select case when next.role = 'user' then next.content end
      from public.chat_messages next
      where next.user_name = m.user_name and next.conversation_id = m.conversation_id and next.id > m.id
        and next.created_at < m.created_at + interval '4 hours'
      order by next.id limit 1
    ) as reply
    from public.chat_messages m
    where m.user_name = $1 and m.kind = 'checkin' and m.created_at > now() - make_interval(days => $2)
    order by m.id
    `,
    [userName, LOOKBACK_DAYS]
  );
  if (!rows.length) return "";
  const lines = rows.map((row) => {
    const when = localDateTime(row.at).replace("T", " ");
    return `${when} you: ${row.content}\n  they: ${row.reply ? row.reply.slice(0, 400) : "(no answer)"}`;
  });
  return `<past_check_ins>\n${lines.join("\n")}\n</past_check_ins>`;
}

// Facts for judging whether they've fallen behind on logging.
async function loggingState(db: Pool, userName: string, date: string) {
  const yesterday = addDays(date, -1);
  const [{ rows }, habits, logs] = await Promise.all([
    db.query<{ meals: number; last: Date | null }>(
      `select count(*)::int as meals, max(created_at) as last from public.macro_entries where user_name = $1 and entry_date = $2::date`,
      [userName, date]
    ),
    listHabits(db, userName),
    listHabitLogs(db, userName, yesterday, yesterday)
  ]);
  const logged = new Set(logs.map((log) => log.habitId));
  const unmarked = habits.filter((habit) => trackedOn(habit, yesterday) && !logged.has(habit.id)).map((habit) => habit.name);
  const meals = rows[0]?.meals ?? 0;
  return [
    "<logging>",
    meals ? `Food logged today: ${meals} entries, the last at ${localDateTime(rows[0].last!).slice(11)}.` : "Food logged today: nothing yet.",
    unmarked.length ? `Yesterday's habits still unmarked: ${unmarked.join(", ")}.` : "Yesterday's habits: all marked.",
    "</logging>"
  ].join("\n");
}

async function context(db: Pool, userName: string, date: string, kind: NudgeKind) {
  const [sources, journal, profile, conversations, conversationId, call, past, logging] = await Promise.all([
    loadBodySources(db, userName, date),
    listJournalEntries(db, userName, addDays(date, -3), date),
    getProfile(db, userName),
    describeRecentConversations(db, userName, date),
    currentConversation(db, userName),
    getDailyCall(db, userName, date),
    kind === "nudge" ? pastCheckIns(db, userName) : "",
    kind === "nudge" ? loggingState(db, userName, date) : ""
  ]);
  const state = buildBodyState(sources, date);
  const [today, { rows: recent }] = await Promise.all([
    listMessages(db, userName, conversationId, 16),
    db.query(
      `select 1 from public.chat_messages where user_name = $1 and role = 'user' and created_at > now() - make_interval(mins => $2) limit 1`,
      [userName, MID_CHAT_MINUTES]
    )
  ]);
  return {
    conversationId,
    midChat: recent.length > 0,
    prompt: [
      `Now: ${localDateTime()} (local).`,
      describeProfile(profile, date),
      `<body_state>\n${JSON.stringify(state)}\n</body_state>`,
      call ? `<todays_call>\n${call.headline}\n${call.note}\n</todays_call>` : "",
      journal.length ? `<journal>\n${journal.map((entry) => `${entry.date} ${entry.kind}: ${entry.body}`).join("\n")}\n</journal>` : "",
      conversations,
      past,
      logging,
      today.length ? `<today_chat>\n${today.map((message) => `${message.role}: ${message.content.slice(0, 600)}`).join("\n")}\n</today_chat>` : ""
    ]
      .filter(Boolean)
      .join("\n\n")
  };
}

// Claude's message for a wind-down or check-in, or null when a check-in
// isn't worth sending. `guidance` is the reminder's optional message: the
// owner's note on what to focus on.
export async function writeNudge(db: Pool, userName: string, date: string, kind: NudgeKind, guidance: string | null, options: { ignoreMidChat?: boolean } = {}) {
  const { conversationId, midChat, prompt } = await context(db, userName, date, kind);
  if (kind === "nudge" && midChat && !options.ignoreMidChat) {
    return { conversationId, text: null, skipped: "they're mid-chat", wait: true };
  }
  const run = await runClaude({
    system: `${VOICE}\n\n${kind === "winddown" ? WIND_DOWN : CHECK_IN}${guidance ? `\n\nTheir note for this reminder: ${guidance}` : ""}`,
    prompt,
    effort: "low",
    maxTurns: 1
  });
  const text = run.text.trim().replace(/^["“]|["”]$/g, "").trim();
  if (!text || text.startsWith(SKIP)) {
    return { conversationId, text: kind === "winddown" ? WIND_DOWN_FALLBACK : null, skipped: "Claude found nothing worth sending", wait: false };
  }
  return { conversationId, text: text.slice(0, MAX_LENGTH), skipped: null, wait: false };
}

// Writes the message and posts it as the chat's next message. Returns its text
// for the push (null when there's nothing to send), and `wait` when a check-in
// held off because they're mid-chat and should be tried again next hour. A
// wind-down falls back to plain text when Claude fails; a check-in is skipped.
export async function postNudge(db: Pool, userName: string, date: string, kind: NudgeKind, guidance: string | null) {
  const messageKind = kind === "winddown" ? "winddown" : "checkin";
  try {
    const { conversationId, text, wait, skipped } = await writeNudge(db, userName, date, kind, guidance);
    if (!text) return { text: null, wait, outcome: `skipped: ${skipped}` };
    await appendAssistantMessage(db, userName, conversationId, text, messageKind);
    return { text, wait: false, outcome: skipped ? `sent the plain fallback: ${skipped}` : "sent" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown";
    console.error(`${kind} failed`, message);
    if (kind !== "winddown") return { text: null, wait: false, outcome: `failed: ${message.slice(0, 160)}` };
    await appendAssistantMessage(db, userName, await currentConversation(db, userName), WIND_DOWN_FALLBACK, messageKind).catch(() => undefined);
    return { text: WIND_DOWN_FALLBACK, wait: false, outcome: `sent the plain fallback: writing it failed (${message.slice(0, 120)})` };
  }
}
