"use client";

// A habit's detail, opened from its name on the Habits grid (Dec 25, 2026):
// this week so far against the 8-week average, its streak, a bar a week
// (Monday to Sunday) for the last 8 against the weekly goal, what counts, and
// Edit.
import { BottomSheet } from "./bottom-sheet";
import { HabitEditor } from "./habit-editor";
import { addDays, mondayOf } from "@/lib/dates";
import { describeDays, describeGoal, formatMinutes, habitAmount, scaleGuideLines, type Habit, type HabitLog } from "@/lib/habits";

const WEEKS = 8;
const CHART_HEIGHT = 120;
const labelFormat = new Intl.DateTimeFormat("en-US", { month: "numeric", day: "numeric", timeZone: "UTC" });

// "2h 25m", "10", "3 days"
export function shortAmount(habit: Habit, amount: number | null) {
  if (amount == null) return "–";
  if (habit.measure === "minutes") return amount ? formatMinutes(Math.round(amount)) : "0";
  if (habit.measure === "intensity") return `${amount}d`;
  return String(Math.round(amount * 10) / 10);
}

// The weekly goal (the day's goal times the days a week it's tracked) and
// where a week turns amber and red, from the habit's bands or default steps.
function weekTarget(habit: Habit) {
  if (habit.goal == null || habit.measure === "intensity") return null;
  const days = habit.days?.length ?? 7;
  const goal = habit.goal * days;
  if (habit.direction === "limit") {
    return { goal, color: (amount: number) => (amount <= goal ? "met" : amount <= (habit.bands ? habit.bands.red * days : goal * 1.5 || days) ? "miss-1" : "miss-3") };
  }
  const floor = habit.bands ? habit.bands.red * days : goal * 0.7;
  return { goal, color: (amount: number) => (amount >= goal ? "met" : amount >= floor ? "miss-1" : "miss-3") };
}

export function HabitSheet({
  habit,
  logs,
  today,
  streak,
  reminderHour,
  onClose
}: {
  habit: Habit;
  logs: HabitLog[];
  today: string;
  streak?: { current: number; best: number };
  reminderHour: number | null;
  onClose: () => void;
}) {
  // Calendar weeks, Monday to Sunday; this one so far.
  const weeks = Array.from({ length: WEEKS }, (_, index) => {
    const from = addDays(mondayOf(today), -7 * (WEEKS - 1 - index));
    const to = addDays(from, 6) < today ? addDays(from, 6) : today;
    return { from, amount: habitAmount(habit, logs, from, to) };
  });
  const logged = weeks.filter((week) => week.amount != null).map((week) => week.amount!);
  // The average of the whole weeks before this one, so a week in progress
  // doesn't pull it down.
  const done = weeks.slice(0, -1).filter((week) => week.amount != null).map((week) => week.amount!);
  const average = done.length ? done.reduce((sum, value) => sum + value, 0) / done.length : null;
  const target = weekTarget(habit);
  const top = Math.max(1, target?.goal ?? 0, ...logged) * 1.1;
  const goal = describeGoal(habit);
  const unit = habit.measure === "minutes" ? "Minutes" : habit.measure === "intensity" ? "Days used" : habit.unit ? habit.unit[0].toUpperCase() + habit.unit.slice(1) : "Amount";

  return (
    <BottomSheet title={habit.name} onClose={onClose}>
      <div className="habit-sheet-stats">
        <div>
          <span>This week</span>
          <strong>{shortAmount(habit, weeks[WEEKS - 1].amount)}</strong>
        </div>
        <div>
          <span>Avg week</span>
          <strong>{shortAmount(habit, average == null ? null : Math.round(average * 10) / 10)}</strong>
        </div>
        <div>
          <span>Streak</span>
          <strong>{streak ? `${streak.current} ${streak.current === 1 ? "day" : "days"}` : "–"}</strong>
        </div>
      </div>

      <div className="habit-sheet-chart">
        <div className="habit-sheet-chart-head">
          <h3>{unit} a week</h3>
          {target ? (
            <span>
              <i /> goal {target.goal === 0 ? "none" : shortAmount(habit, target.goal)}
            </span>
          ) : null}
        </div>
        <div className="habit-sheet-bars" style={{ height: CHART_HEIGHT }}>
          {weeks.map((week) => (
            <span
              key={week.from}
              className={week.amount == null ? "empty" : target ? target.color(week.amount) : "plain"}
              style={{ height: week.amount == null ? 0 : Math.max(2, Math.round((week.amount / top) * CHART_HEIGHT)) }}
              title={shortAmount(habit, week.amount)}
            />
          ))}
          {target && target.goal > 0 ? <i style={{ bottom: Math.round((target.goal / top) * CHART_HEIGHT) }} /> : null}
        </div>
        <div className="habit-sheet-labels">
          {weeks.map((week) => (
            <span key={week.from}>{labelFormat.format(new Date(`${week.from}T00:00:00Z`))}</span>
          ))}
        </div>
      </div>

      <div className="habit-sheet-rule">
        <span>{[goal ? `Goal: ${goal}` : "No goal set", habit.days ? describeDays(habit.days) : null].filter(Boolean).join(" · ")}</span>
        {habit.description ? <small>{habit.description}</small> : null}
        {habit.scaleGuide ? (
          <ul>
            {scaleGuideLines(habit.scaleGuide).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
        <HabitEditor habit={habit} reminderHour={reminderHour} />
      </div>
    </BottomSheet>
  );
}
