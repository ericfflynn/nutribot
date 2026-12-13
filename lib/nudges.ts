// Messages Claude starts (Dec 10, 2026): the weeknight wind-down and a few
// check-ins through the day. Each is a reminder row the owner controls on the
// Habits tab (kinds winddown and nudge, lib/reminder-rules.ts); when one is
// due, Claude writes it from the day's picture, their journal and profile, and
// it lands in the chat and as a push. Claude decides whether a check-in is
// worth sending; code only checks it answered.
import type { Pool } from "pg";
import { runClaude } from "./claude-brain";
import { addDays, localDateTime } from "./dates";
import { listJournalEntries } from "./journal";
import { appendAssistantMessage, currentConversation, listMessages } from "./chat";
import { getProfile } from "./profile";
import { describeProfile } from "./profile-core";
import { describeRecentConversations } from "./chat-summaries";
import { buildBodyState } from "./body-state/build";
import { getDailyCall } from "./body-state/call";
import { loadBodySources } from "./body-state/load";

export type NudgeKind = "winddown" | "nudge";

// A check-in waits (and is retried next hour) when they've written to the
// chat this recently.
const QUIET_AFTER_CHAT_MINUTES = 60;
const MAX_LENGTH = 500;
const SKIP = "SKIP";

export const WIND_DOWN_FALLBACK = "Time to start winding down for bed.";

const VOICE = `You are NutriBot, the owner's coach and companion in a private health app only they use. You know them: <profile> is who they are and what they're working toward, in sections addressed to them. Write the way a friend who coaches them would text: warm, direct, plain words, short sentences. No greeting (not even "Hey"), no sign-off, no emoji, no lists or markdown, no lecturing. Times in 12-hour form (10:15 pm). Use their data when it makes the point ("recovery's at 31 after two short nights"), never as a report. Never state a habit count or streak (days clean, nights in a row) unless <body_state> shows that exact number; say "lately" instead. Reply with only the message.`;

const WIND_DOWN = `It's a weeknight, around bedtime minus an hour or two. Write tonight's wind-down nudge, 1-3 sentences: a reminder to start winding down and why it matters to them, from their own goals in <profile>. Make today the reason when it is one: if they're run down (low recovery, short or poor sleep last night, sick or hurting, a hard training day, a rough day in their journal, drinks), say so plainly and tie it to tonight. When things look fine, keep it light. If an evening habit they're building (reading, say) went undone or unlogged last night in <body_state>'s habits, remind them of it tonight by name; that can be the suggestion. Otherwise at most one small concrete suggestion (screens away, a time to be in bed). Don't repeat what <today_chat> already said tonight.`;

const CHECK_IN = `Write an unprompted check-in to send them now, 1-2 sentences ending in one real question. Pick one thing going on with them that a friend would ask about: something from their journal (a stressor, an event, a plan, how they were feeling), an open illness or injury, a rough night, a goal they're chasing this week. Be specific to it; never a generic "how's your day?". Don't ask about something they've already answered today in <today_chat>, and don't chase missing logs. If nothing is worth checking in about right now, reply with exactly ${SKIP}.`;

async function context(db: Pool, userName: string, date: string) {
  const [sources, journal, profile, conversations, conversationId, call] = await Promise.all([
    loadBodySources(db, userName, date),
    listJournalEntries(db, userName, addDays(date, -3), date),
    getProfile(db, userName),
    describeRecentConversations(db, userName, date),
    currentConversation(db, userName),
    getDailyCall(db, userName, date)
  ]);
  const state = buildBodyState(sources, date);
  const [today, { rows: recent }] = await Promise.all([
    listMessages(db, userName, conversationId, 16),
    db.query(
      `select 1 from public.chat_messages where user_name = $1 and role = 'user' and created_at > now() - make_interval(mins => $2) limit 1`,
      [userName, QUIET_AFTER_CHAT_MINUTES]
    )
  ]);
  return {
    conversationId,
    chattedRecently: recent.length > 0,
    prompt: [
      `Now: ${localDateTime()} (local).`,
      describeProfile(profile, date),
      `<body_state>\n${JSON.stringify(state)}\n</body_state>`,
      call ? `<todays_call>\n${call.headline}\n${call.note}\n</todays_call>` : "",
      journal.length ? `<journal>\n${journal.map((entry) => `${entry.date} ${entry.kind}: ${entry.body}`).join("\n")}\n</journal>` : "",
      conversations,
      today.length ? `<today_chat>\n${today.map((message) => `${message.role}: ${message.content.slice(0, 600)}`).join("\n")}\n</today_chat>` : ""
    ]
      .filter(Boolean)
      .join("\n\n")
  };
}

// Claude's message for a wind-down or check-in, or null when a check-in
// isn't worth sending (or they're mid-conversation). `guidance` is the
// reminder's optional message: the owner's note on what to focus on.
export async function writeNudge(db: Pool, userName: string, date: string, kind: NudgeKind, guidance: string | null, options: { ignoreRecentChat?: boolean } = {}) {
  const { conversationId, chattedRecently, prompt } = await context(db, userName, date);
  if (kind === "nudge" && chattedRecently && !options.ignoreRecentChat) {
    return { conversationId, text: null, skipped: "they chatted in the last hour", wait: true };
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
  try {
    const { conversationId, text, wait } = await writeNudge(db, userName, date, kind, guidance);
    if (!text) return { text: null, wait };
    await appendAssistantMessage(db, userName, conversationId, text);
    return { text, wait: false };
  } catch (error) {
    console.error(`${kind} failed`, error instanceof Error ? error.message : "unknown");
    if (kind !== "winddown") return { text: null, wait: false };
    await appendAssistantMessage(db, userName, await currentConversation(db, userName), WIND_DOWN_FALLBACK).catch(() => undefined);
    return { text: WIND_DOWN_FALLBACK, wait: false };
  }
}
