import { ChatPromptButton } from "../chat-sheet";
import { HabitEditor } from "../habit-editor";
import { HabitGrid, LogToday } from "../habit-logger";
import { HabitsMore } from "../habits-more";
import { JournalHistory } from "../journal-ui";
import { RemindersCard } from "../reminders-toggle";
import { AppShell, Login } from "../shared-ui";
import { getSessionUser } from "@/lib/auth";
import { addDays, rollingDateWindow, todayLocalDate } from "@/lib/dates";
import { describeDays, describeGoal, habitStreaks, habitTotal, listHabitLogs, listHabits, scaleGuideLines, type Habit } from "@/lib/habits";
import { listJournalEntries } from "@/lib/journal";
import { listReminders, remindersSentOn, vapidPublicKey } from "@/lib/reminders";
import { getPool } from "@/lib/supabase";
import { weekStartOf } from "@/lib/workouts";

export const dynamic = "force-dynamic";

// The grid pages back 12 weeks; streaks read up to a year.
const WINDOW_DAYS = 84;
const STREAK_DAYS = 365;
// Journal entries loaded for tag filters and patterns.
const JOURNAL_DAYS = 90;

const dayFormat = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

function formatDay(date: string) {
  return dayFormat.format(new Date(`${date}T00:00:00Z`));
}

function describeMeasure(habit: Habit) {
  const measure =
    habit.measure === "intensity" ? "Rated light, moderate or heavy" : habit.measure === "count" ? `Counted in ${habit.unit}` : "Minutes";
  const goal = describeGoal(habit);
  return [measure, goal ? `goal: ${goal.toLowerCase()}` : "no goal set", habit.days ? describeDays(habit.days) : null]
    .filter(Boolean)
    .join(" · ");
}

export default async function HabitsPage() {
  const user = await getSessionUser();
  if (!user) {
    return <Login />;
  }
  const today = todayLocalDate();
  const db = getPool();
  if (!db) {
    return (
      <AppShell user={user} date={today} active="habits" title="Habits">
        <p className="footnote">Add DATABASE_URL to see your data.</p>
      </AppShell>
    );
  }

  const days = rollingDateWindow(today, WINDOW_DAYS);
  const [allHabits, logs, journal, reminders, sent] = await Promise.all([
    listHabits(db, user.name, true),
    listHabitLogs(db, user.name, addDays(today, -(STREAK_DAYS - 1)), today),
    listJournalEntries(db, user.name, addDays(today, -(JOURNAL_DAYS - 1)), today),
    listReminders(db, user.name),
    remindersSentOn(db, user.name, today)
  ]);
  const habits = allHabits.filter((habit) => habit.active);
  const archived = allHabits.filter((habit) => !habit.active);
  const streaks = Object.fromEntries(habits.map((habit) => [habit.id, habitStreaks(habit, logs, addDays(today, -(STREAK_DAYS - 1)), today)]));
  const gridLogs = logs.filter((log) => log.date >= days[0]);
  // This week (Monday through today) and all of last week, per habit.
  const weekStart = weekStartOf(today);
  const weekTotals = habits.map((habit) => ({
    habit,
    now: habitTotal(habit, logs, weekStart, today),
    last: habitTotal(habit, logs, addDays(weekStart, -7), addDays(weekStart, -1))
  }));
  const habitReminder = new Map(
    reminders.filter((reminder) => reminder.kind === "habit").map((reminder) => [reminder.habitId, reminder.hour])
  );

  return (
    <AppShell user={user} date={today} active="habits" title="Habits">
      {habits.length ? <LogToday habits={habits} logs={gridLogs} today={today} /> : null}

      {habits.length ? <HabitGrid habits={habits} days={days} logs={gridLogs} streaks={streaks} /> : null}

      {habits.length ? (
        <section className="card" aria-label="This week">
          <div className="card-heading">
            <h2 className="card-title">This week</h2>
            <span className="habit-totals-note">Since Monday</span>
          </div>
          <ul className="habit-totals">
            {weekTotals.map(({ habit, now, last }) => (
              <li key={habit.id}>
                <span>{habit.name}</span>
                <strong>{now}</strong>
                <small>last week {last.toLowerCase()}</small>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <HabitsMore
        sections={[
          {
            id: "habits",
            label: "Edit habits",
            content: (
      <section className="card" aria-label="Tracked habits">
        <div className="card-heading">
          <h2 className="card-title">Tracked habits</h2>
          <ChatPromptButton prompt="Start tracking ">Add</ChatPromptButton>
        </div>
        <ul className="habit-list">
          {habits.map((habit) => (
            <li key={habit.id}>
              <div className="habit-list-head">
                <strong>{habit.name}</strong>
                <HabitEditor
                  key={JSON.stringify([habit, habitReminder.get(habit.id)])}
                  habit={habit}
                  reminderHour={habitReminder.get(habit.id) ?? null}
                />
              </div>
              {habit.description ? <span>{habit.description}</span> : null}
              <span>{describeMeasure(habit)}</span>
              {habit.scaleGuide ? (
                <ul>
                  {scaleGuideLines(habit.scaleGuide).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
        {archived.length ? (
          <details className="habit-archived">
            <summary>Stopped tracking ({archived.length})</summary>
            <ul className="habit-list">
              {archived.map((habit) => (
                <li key={habit.id}>
                  <div className="habit-list-head">
                    <strong>{habit.name}</strong>
                    <HabitEditor key={JSON.stringify(habit)} habit={habit} reminderHour={null} />
                  </div>
                  <span>{describeMeasure(habit)}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <p className="footnote">Edits keep each habit's history. You can also tell the chat what to change.</p>
      </section>
            )
          },
          {
            id: "reminders",
            label: "Reminders",
            content: (
      <RemindersCard
        publicKey={vapidPublicKey()}
        reminders={reminders}
        habits={habits.map((habit) => ({ id: habit.id, name: habit.name }))}
        sentToday={Object.fromEntries(sent)}
        today={today}
      />
            )
          },
          {
            id: "journal",
            label: "Journal",
            content: <JournalHistory entries={journal} recentFrom={addDays(today, -13)} rangeDays={JOURNAL_DAYS} />
          }
        ]}
      />
    </AppShell>
  );
}
