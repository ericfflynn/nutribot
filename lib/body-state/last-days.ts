// The last week for the morning call (docs/chat-redesign-plan.md, Phase 4):
// one line per day, so the call sees how the week flowed and not only today.
// A day's own state has its sleep, recovery and mood; the next day's state
// has how the day ended (strain, food, water, habits), as its "yesterday".
import type { Pool } from "pg";
import type { WorkoutSession } from "../workouts";
import { addDays } from "../dates";
import { listBodyStates } from "./store";
import type { BodyState } from "./types";

export const LAST_DAYS = 7;

const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });

const OUTCOMES: Record<string, string> = { met: "met", used: "used", "miss-1": "missed a little", "miss-2": "missed", "miss-3": "missed badly" };

function hours(minutes: number) {
  return `${Math.floor(minutes / 60)}h ${String(Math.round(minutes % 60)).padStart(2, "0")}m`;
}

// One line for `date`. `day` is that date's state, `next` the following
// date's (today's live state for yesterday); either may be missing.
export function dayLine(date: string, day: BodyState | null, next: BodyState | null, sessions: readonly WorkoutSession[], call: string | null) {
  const parts: string[] = [];
  const sleep = day?.physical.sleep.minutes;
  if (sleep != null) parts.push(`sleep ${hours(sleep)}`);
  const recovery = day?.physical.recovery.score;
  if (recovery != null) parts.push(`recovery ${recovery}`);
  const strain = next?.physical.load.strainYesterday;
  if (strain != null) parts.push(`strain ${Math.round(strain * 10) / 10}`);
  const workouts = sessions.filter((session) => session.date === date);
  parts.push(
    workouts.length
      ? `trained: ${workouts.map((session) => `${session.name}${session.rpe != null ? ` (RPE ${session.rpe})` : ""}`).join(", ")}`
      : "no workout logged"
  );
  const fuel = next?.physical.fuel.yesterday;
  if (fuel) {
    parts.push(`${fuel.calories} of ${fuel.caloriesTarget} kcal, protein ${fuel.proteinG} of ${fuel.proteinTarget} g`);
    if (fuel.waterOz != null) parts.push(`water ${fuel.waterOz} of ${fuel.waterTarget} oz`);
  } else if (next) {
    parts.push("no meals logged");
  }
  const habits = next?.lifestyle.habits.yesterday.filter((item) => item.outcome in OUTCOMES);
  if (habits?.length) parts.push(`habits: ${habits.map((item) => `${item.habit} ${OUTCOMES[item.outcome]}`).join(", ")}`);
  const mood = day?.mental.mood.mood;
  if (mood && mood.date === date) parts.push(`mood ${mood.value}`);
  if (call) parts.push(`your call: ${call}`);
  return `${weekday.format(new Date(`${date}T00:00:00Z`))} ${date}: ${parts.join(" · ")}`;
}

// The days before `today`, oldest first, from stored states, the call each
// day got, and today's live state for how yesterday ended.
export async function describeLastDays(db: Pool, userName: string, today: BodyState, sessions: readonly WorkoutSession[]) {
  const date = today.meta.date;
  const from = addDays(date, -LAST_DAYS);
  const [stored, calls] = await Promise.all([
    listBodyStates(db, userName, from, addDays(date, -1)),
    db.query<{ date: string; headline: string }>(
      `
      select distinct on (state_date) to_char(state_date, 'YYYY-MM-DD') as "date", call->>'headline' as "headline"
      from public.body_states
      where user_name = $1 and state_date between $2::date and $3::date and call is not null
      order by state_date, version desc
      `,
      [userName, from, addDays(date, -1)]
    )
  ]);
  const states = new Map(stored.map((row) => [row.date, row.state]));
  states.set(date, today);
  const headlines = new Map(calls.rows.map((row) => [row.date, row.headline]));
  const lines = Array.from({ length: LAST_DAYS }, (_, index) => {
    const day = addDays(from, index);
    return dayLine(day, states.get(day) ?? null, states.get(addDays(day, 1)) ?? null, sessions, headlines.get(day) ?? null);
  });
  return `<last_7_days>\n${lines.join("\n")}\n</last_7_days>`;
}
