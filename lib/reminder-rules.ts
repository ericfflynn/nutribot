// Which reminders are due and what they say. Pure, no database or push: the
// cron route (lib/reminders.ts) loads the state and sends. Plan:
// docs/journal-habits-plan.md#reminders.
//
// Reminders are rows the owner edits. Each fires at most once a day in its
// local hour, plus once more after a snooze. A reminder for something already
// logged today stays quiet, and everything due in the same run goes out as
// one notification.

export const REMINDER_KINDS = ["checkin", "journal", "habits", "habit", "custom", "winddown", "nudge"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export const REMINDER_KIND_LABELS: Record<ReminderKind, string> = {
  checkin: "Check-in",
  journal: "Journal",
  habits: "Unlogged habits",
  habit: "One habit",
  custom: "Custom message",
  winddown: "Wind down (Claude writes it)",
  nudge: "Check-ins from Claude"
};

// Kinds whose message Claude writes when they're due (lib/nudges.ts), sent on
// their own rather than as a line in the reminders' notification.
export const CLAUDE_KINDS: readonly ReminderKind[] = ["winddown", "nudge"];

// Check-ins (kind nudge, Dec 10, 2026): up to this many a day at random
// hours from the reminder's hour through NUDGE_LAST_HOUR, at least NUDGE_GAP
// hours apart. The hours are picked from the date, so every hourly run agrees.
// The wind-down is the evening's own message.
export const NUDGES_PER_DAY = 2;
export const NUDGE_LAST_HOUR = 19;
const NUDGE_GAP = 3;

function seeded(text: string) {
  let seed = 2166136261;
  for (const char of text) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  return () => {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822507);
    seed = Math.imul(seed ^ (seed >>> 13), 3266489909);
    return ((seed ^= seed >>> 16) >>> 0) / 4294967296;
  };
}

export function nudgeHours(reminder: Pick<ReminderRule, "id" | "hour">, date: string): number[] {
  const random = seeded(`${reminder.id}:${date}`);
  const window = Array.from({ length: Math.max(0, NUDGE_LAST_HOUR - reminder.hour + 1) }, (_, index) => reminder.hour + index);
  // A random greedy pick can strand itself short of NUDGES_PER_DAY, so try a
  // few seeded orders and keep the fullest.
  let best: number[] = [];
  for (let attempt = 0; attempt < 12 && best.length < NUDGES_PER_DAY; attempt++) {
    const candidates = [...window];
    for (let index = candidates.length - 1; index > 0; index--) {
      const swap = Math.floor(random() * (index + 1));
      [candidates[index], candidates[swap]] = [candidates[swap], candidates[index]];
    }
    const picked: number[] = [];
    for (const hour of candidates) {
      if (picked.length >= NUDGES_PER_DAY) break;
      if (picked.every((other) => Math.abs(other - hour) >= NUDGE_GAP)) picked.push(hour);
    }
    if (picked.length > best.length) best = picked;
  }
  return best.sort((a, b) => a - b);
}

// The check-in time a run at this hour stands in for: the latest picked hour
// at or before it, through NUDGE_LAST_HOUR. A check-in held back while the
// owner is mid-chat is retried each hour until it goes out or the next one's
// hour comes, so a busy afternoon delays it rather than losing it (Dec 13,
// 2026).
export function nudgeSlot(reminder: Pick<ReminderRule, "id" | "hour">, date: string, hour: number): number | null {
  if (hour > NUDGE_LAST_HOUR) return null;
  const earlier = nudgeHours(reminder, date).filter((slot) => slot <= hour);
  return earlier.length ? earlier[earlier.length - 1] : null;
}

// What a send is recorded as in reminder_sends: the reminder, and for a
// check-in its hour too, since it can go out more than once a day.
export function sendKey(reminder: Pick<ReminderRule, "id" | "kind">, hour: number) {
  return reminder.kind === "nudge" ? `${reminder.id}@${hour}` : reminder.id;
}

export type ReminderRule = {
  id: string;
  kind: ReminderKind;
  habitId: string | null;
  habitName: string | null;
  hour: number; // local hour, 0-23; Vercel Cron fires anywhere in it
  days: number[] | null; // 0 Sunday-6 Saturday; null for every day
  message: string | null; // custom text; also overrides the built-in body
  enabled: boolean;
  snoozedUntil: string | null; // ISO timestamp
  skipDate: string | null; // dismissed for this local date
};

// What's logged today, so reminders for done things stay quiet.
export type DayState = {
  journaled: boolean;
  loggedHabitIds: Set<string>;
  // Active habits tracked today (their frequency) with nothing logged yet.
  unloggedHabits: { id: string; name: string }[];
};

export type Notification = { title: string; body: string; url: string; reminderIds: string[] };

export type DueContext = {
  date: string; // local YYYY-MM-DD
  hour: number; // local hour now
  weekday: number; // 0 Sunday-6 Saturday
  now: number; // epoch ms
  sentToday: Set<string>; // reminder ids already sent today
};

// "8 PM"
export function formatHour(hour: number) {
  const suffix = hour < 12 ? "AM" : "PM";
  return `${hour % 12 || 12} ${suffix}`;
}

// Due now: its hour on one of its days and not sent yet today, or a snooze
// that has run out. A reminder dismissed today never fires again that day.
export function isDue(reminder: ReminderRule, context: DueContext) {
  if (!reminder.enabled || reminder.skipDate === context.date) return false;
  if (reminder.kind === "nudge") {
    const onDay = !reminder.days || reminder.days.includes(context.weekday);
    const slot = nudgeSlot(reminder, context.date, context.hour);
    return onDay && slot != null && !context.sentToday.has(sendKey(reminder, slot));
  }
  if (reminder.snoozedUntil && Date.parse(reminder.snoozedUntil) <= context.now) return true;
  const onDay = !reminder.days || reminder.days.includes(context.weekday);
  return onDay && reminder.hour === context.hour && !context.sentToday.has(reminder.id);
}

function joinNames(names: string[]) {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// One reminder's line, or null when what it asks for is already done.
export function reminderLine(reminder: ReminderRule, state: DayState): { title: string; body: string } | null {
  const unlogged = state.unloggedHabits.map((habit) => habit.name);
  switch (reminder.kind) {
    case "winddown":
    case "nudge":
      return null; // Claude's, sent on their own
    case "custom":
      return reminder.message ? { title: reminder.message, body: "" } : null;
    case "journal":
      if (state.journaled) return null;
      return { title: "How was today?", body: reminder.message || "Take a minute to journal." };
    case "habits":
      if (!unlogged.length) return null;
      return { title: "Habits", body: reminder.message || `Not logged yet: ${joinNames(unlogged)}.` };
    case "habit":
      if (!reminder.habitId || state.loggedHabitIds.has(reminder.habitId)) return null;
      return { title: reminder.habitName ?? "Habit", body: reminder.message || `Log ${reminder.habitName ?? "it"} for today?` };
    case "checkin": {
      if (state.journaled && !unlogged.length) return null;
      const parts = [
        state.journaled ? null : "How was today?",
        unlogged.length ? `Not logged yet: ${joinNames(unlogged)}.` : null
      ].filter(Boolean);
      return { title: "Check-in", body: reminder.message || parts.join(" ") };
    }
  }
}

const CHECKIN_PROMPT = "Evening check-in";

// Everything due in one run, folded into a single notification. Null when
// nothing needs saying.
export function buildNotification(due: ReminderRule[], state: DayState): Notification | null {
  const lines = due
    .map((reminder) => ({ reminder, line: reminderLine(reminder, state) }))
    .filter((item): item is { reminder: ReminderRule; line: { title: string; body: string } } => item.line != null);
  if (!lines.length) return null;
  const ids = lines.map((item) => item.reminder.id);
  const [first, ...rest] = lines;
  const body = [first.line.body, ...rest.map((item) => [item.line.title, item.line.body].filter(Boolean).join(": "))]
    .filter(Boolean)
    .join("\n");
  const params = new URLSearchParams({ prompt: CHECKIN_PROMPT, reminders: ids.join(",") });
  return { title: first.line.title, body, url: `/chat?${params.toString()}`, reminderIds: ids };
}
