import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell, Login } from "../../../shared-ui";
import { LiftChart } from "../../../charts";
import { LiftActions, TopSetRow } from "../../../lift-ui";
import { getSessionUser } from "@/lib/auth";
import { todayLocalDate } from "@/lib/dates";
import { getPool } from "@/lib/supabase";
import {
  bestScored,
  listExerciseGoals,
  listExercises,
  listTopSets,
  scoreOf,
  sessionScores,
  setLine,
  type ExerciseGoal,
  type ExerciseMeasure,
  type TopSet
} from "@/lib/exercises";

export const dynamic = "force-dynamic";

// A lift's page (Dec 10, 2026; mocked on the "Lift page" canvas): estimated
// max against the goal, a dot per session toward the goal line, the last
// top sets and every goal it has had. Top sets are heavy attempts chasing a
// number, not every set.
const RECENT_SETS = 5;

const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const formatDay = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`));

// "190 × 9", "60 s", "3 × 20": a set or goal in the page's short form.
function shortLine(item: { weightLb: number | null; reps: number | null; sets: number; seconds: number | null }) {
  const sets = item.sets > 1 ? `${item.sets} × ` : "";
  if (item.seconds != null) return `${sets}${item.seconds} s${item.weightLb != null ? ` at ${item.weightLb}` : ""}`;
  return item.weightLb != null ? `${sets}${item.weightLb} × ${item.reps}` : `${sets}${item.reps} reps`;
}

const UNIT: Record<ExerciseMeasure, string> = { weight_reps: " lb", hold: " s", reps: " reps" };
const BEST_LABEL: Record<ExerciseMeasure, string> = { weight_reps: "Est. max", hold: "Best hold", reps: "Best" };

function goalLine(goal: ExerciseGoal, best: number | null) {
  const since = formatDay(goal.createdAt);
  const until = goal.resolvedAt ? formatDay(goal.resolvedAt) : null;
  if (goal.status === "active") {
    const target = scoreOf(goal);
    return { detail: target && best != null ? `Since ${since} · ${Math.min(100, Math.round((best / target) * 100))}%` : `Since ${since}`, status: "Active" };
  }
  const label = goal.status === "reached" ? "Reached ✓" : goal.status === "replaced" ? "Changed" : "Dropped";
  return { detail: `${since} → ${until ?? "?"}`, status: label };
}

function setTags(set: TopSet, sets: TopSet[], bestId: string | null) {
  const heaviest = Math.max(...sets.map((item) => item.weightLb ?? 0));
  return [set.id === bestId ? (set.weightLb != null && set.seconds == null ? "best est." : "best") : null, set.weightLb != null && set.weightLb === heaviest && sets.length > 1 ? "heaviest" : null, set.note].filter(Boolean);
}

export default async function LiftPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ all?: string }> }) {
  const [{ id }, { all }] = await Promise.all([params, searchParams]);
  const user = await getSessionUser();
  if (!user) return <Login />;
  const db = getPool();
  const today = todayLocalDate();
  if (!db) {
    return (
      <AppShell user={user} date={today} active="training" title="Lift">
        <p className="footnote">Add DATABASE_URL to see your lifts.</p>
      </AppShell>
    );
  }
  const exercise = (await listExercises(db, user.name)).find((item) => item.id === id);
  if (!exercise) notFound();
  const [sets, allGoals] = await Promise.all([listTopSets(db, user.name, exercise.id), listExerciseGoals(db, user.name, true)]);
  const goals = allGoals.filter((goal) => goal.exerciseId === exercise.id);
  const goal = goals.filter((item) => item.status === "active").at(-1) ?? null;
  const measure = exercise.measure;
  const best = bestScored(sets);
  const target = goal ? scoreOf(goal) : null;
  const share = best && target ? Math.min(100, Math.round((best.value / target) * 100)) : null;
  const points = sessionScores(sets).map((point) => ({ date: point.date, value: point.value, set: setLine(point.set) }));
  const newestFirst = [...sets].reverse();
  const shown = all === "1" ? newestFirst : newestFirst.slice(0, RECENT_SETS);
  const last = newestFirst[0] ?? null;

  return (
    <AppShell user={user} date={today} active="training" title={exercise.name}>
      {/* Back to the lift's row on Training, not the top of the tab. */}
      <Link href={`/training#lift-${exercise.id}`} className="lift-back">
        ‹ Training
      </Link>
      <p className="lift-muscles">{exercise.primary.join(", ")}</p>

      <section className="card lift-summary" aria-label="Progress">
        <div className="lift-versus">
          <div>
            <span>{BEST_LABEL[measure]}</span>
            <strong className="accent">{best ? best.value : "—"}</strong>
            <small>{best ? shortLine(best.set) : "No top sets yet"}</small>
          </div>
          {goal ? (
            <>
              <span className="lift-vs">vs</span>
              <div>
                <span>Goal</span>
                <strong>{target ?? shortLine(goal)}</strong>
                <small>{shortLine(goal)}</small>
              </div>
            </>
          ) : null}
        </div>
        {share != null ? (
          <div className="lift-progress">
            <div>
              <i style={{ width: `${share}%` }} />
            </div>
            <small>{share}%</small>
          </div>
        ) : null}
        <LiftChart points={points} goal={target} unit={UNIT[measure]} label={`${exercise.name}: ${BEST_LABEL[measure].toLowerCase()} by session`} />
        <p className="footnote">
          {measure === "weight_reps" ? "Estimated max from each session's top set" : "Each session's best"}
          {goal ? "; dashed is the goal" : ""}
        </p>
        <LiftActions
          exerciseId={exercise.id}
          measure={measure}
          today={today}
          best={best?.value ?? null}
          last={last ? { weightLb: last.weightLb, reps: last.reps, sets: last.sets, seconds: last.seconds } : null}
          goal={goal ? { id: goal.id, weightLb: goal.weightLb, reps: goal.reps, sets: goal.sets, seconds: goal.seconds } : null}
        />
      </section>

      {sets.length ? (
        <section className="card lift-list" aria-label="Top sets">
          <h2 className="lift-list-title">{all === "1" ? "Every top set" : "Top sets"}</h2>
          <ul>
            {shown.map((set) => {
              const score = scoreOf(set);
              return (
                <TopSetRow
                  key={set.id}
                  exerciseId={exercise.id}
                  measure={measure}
                  today={today}
                  id={set.id}
                  title={setLine(set)}
                  detail={[formatDay(set.date), ...setTags(set, sets, best?.set.id ?? null)].join(" · ")}
                  aside={measure === "weight_reps" && score != null ? `est. ${score}` : null}
                  initial={{ weightLb: set.weightLb, reps: set.reps, sets: set.sets, seconds: set.seconds, date: set.date, note: set.note }}
                />
              );
            })}
          </ul>
          {sets.length > RECENT_SETS ? (
            <Link className="lift-more" href={all === "1" ? `/training/lifts/${exercise.id}` : `/training/lifts/${exercise.id}?all=1`}>
              {all === "1" ? "Show the last 5" : `Show all ${sets.length}`}
            </Link>
          ) : null}
          <p className="footnote">Tap a set to fix or delete it.</p>
        </section>
      ) : null}

      {goals.length ? (
        <section className="card lift-list" aria-label="Goals">
          <h2 className="lift-list-title">Goals</h2>
          <ul>
            {[...goals].reverse().map((item) => {
              const line = goalLine(item, best?.value ?? null);
              return (
                <li key={item.id}>
                  <div className="lift-row static">
                    <span>
                      <strong>{shortLine(item)}</strong>
                      <small>{line.detail}</small>
                    </span>
                    <small className={item.status === "active" ? "accent" : undefined}>{line.status}</small>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {measure === "weight_reps" ? (
        <p className="footnote lift-about">
          Est. max is weight × (1 + reps ÷ 30), from sets of 10 reps or fewer. A goal is reached by a set actually done.
        </p>
      ) : null}
    </AppShell>
  );
}
