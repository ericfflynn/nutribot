import Link from "next/link";
import { AppShell, Login } from "../shared-ui";
import { BodyMap, type MuscleView } from "../body-map";
import { LabelButton, MergeControls, RestoreButton, SameWorkout, WorkoutEditor } from "../training-ui";
import { AddLift } from "../lift-ui";
import { getSessionUser } from "@/lib/auth";
import { addDays, currentWeekToDate, todayLocalDate } from "@/lib/dates";
import { ZONES, getZoneBounds, zoneGoalsOf, zoneMinutes, type ZoneMinutes } from "@/lib/health/zones";
import { WorkoutZones, ZoneLadder } from "../zone-ladder";
import { SwipeGallery } from "../swipe-gallery";
import { SheetRow } from "../bottom-sheet";
import { listHealthWorkouts, type HealthWorkout } from "@/lib/health/queries";
import { listZoneEstimates } from "@/lib/health/zone-estimate";
import { getPool, getUserGoals } from "@/lib/supabase";
import { listSoreness } from "@/lib/body-log";
import { getBodyState } from "@/lib/body-state/load";
import { bestOf, goalProgress, listExerciseGoals, listExercises, listTopSets, setLine } from "@/lib/exercises";
import { isPossibleDuplicate, type WorkoutRecord } from "@/lib/health/dedupe-rules";
import {
  ACTIVITY_LABELS,
  INTENSITY_RULES,
  bucketOf,
  targetOf,
  fatigueLevel,
  intensityOf,
  muscleWeekOf,
  splitOf,
  loadOf,
  lastHitAgo,
  TRACKED_MUSCLES,
  canLabel,
  sameWorkoutQuestions,
  splitKinds,
  WORKOUT_TYPE_LABELS,
  musclesOf,
  listFitbitWorkouts,
  listWorkoutSessions,
  type FitbitWorkout,
  type WorkoutSession,
  type WorkoutType,
  weekStartOf,
  workoutTypeOf
} from "@/lib/workouts";

export const dynamic = "force-dynamic";

// A muscle counts as done for the week at this many points: a hit is 3, but
// 2 (a medium session) is close enough (the owner, Dec 2, 2026).
const DONE_AT = 2;
// The timeline shows this many days back from today, whatever the week, and
// pages back by as many.
const LOOKBACK_DAYS = 7;
// The timeline goes back at most this many days.
const HISTORY_DAYS = 56;
const dayFormat = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });


const clockFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });


function formatDay(date: string) {
  return dayFormat.format(new Date(`${date}T00:00:00Z`));
}

// When a muscle was last worked, in days: "today", "3d".
function lastHitLabel(ago: number) {
  return ago === 0 ? "today" : `${ago}d`;
}

function formatClock(localDateTime: string) {
  return clockFormat.format(new Date(`${localDateTime}:00Z`));
}


// A logged session's chips: each muscle with the points it added ("Quads +3"),
// a group logged whole as one chip per muscle in it, cardio and mobility plain.
function pointChips(session: WorkoutSession): string[] {
  const points = new Map<string, number>();
  const plain: string[] = [];
  for (const name of session.muscleGroups) {
    const muscles = musclesOf(name);
    if (!muscles.length) {
      plain.push(name);
      continue;
    }
    const value = INTENSITY_RULES[intensityOf(session, name)].points;
    for (const muscle of muscles) points.set(muscle, Math.max(points.get(muscle) ?? 0, value));
  }
  return [...[...points].map(([muscle, value]) => `${muscle} +${value}`), ...plain];
}

type RecentItem = {
  key: string;
  date: string;
  sort: string;
  title: string;
  detail: string;
  zones: ZoneMinutes | null;
  chips: string[];
  minutes: number | null;
  workoutType: WorkoutType;
  session: WorkoutSession | null;
  // Watch workout id, for merging and separating recordings.
  fitbitId: string | null;
  mergedCount: number;
  overlaps: { id: string; label: string }[];
  // Set when the Fitbit workout has nothing logged for it.
  labelPrompt: string | null;
  status: string | null;
  // The recording that may be this no-watch workout.
  sameAs: { id: string; label: string } | null;
};

// A watch workout in the shape the duplicate rules compare. Local times are
// fine here: both sides of a comparison are in the same zone.
function asRecord(workout: FitbitWorkout): WorkoutRecord {
  return {
    id: workout.id,
    type: workout.type,
    startedAt: Date.parse(`${workout.startedAt}:00Z`),
    endedAt: Date.parse(`${workout.endedAt}:00Z`),
    activeMinutes: workout.activeMinutes,
    calories: workout.calories,
    avgHr: workout.avgHr,
    distanceMiles: null,
    steps: null
  };
}

export default async function TrainingPage({ searchParams }: { searchParams: Promise<{ ignored?: string; days?: string }> }) {
  const { ignored: ignoredParam, days: daysParam } = await searchParams;
  // How many days the timeline shows: 7, and 7 more per "Earlier".
  const lookbackDays =
    Math.min(HISTORY_DAYS, Math.max(LOOKBACK_DAYS, Math.ceil((Number(daysParam) || LOOKBACK_DAYS) / LOOKBACK_DAYS) * LOOKBACK_DAYS));
  const showIgnored = ignoredParam === "1";
  const user = await getSessionUser();
  if (!user) {
    return <Login />;
  }

  const today = todayLocalDate();
  const start = addDays(today, -(HISTORY_DAYS - 1));
  const db = getPool();
  if (!db) {
    return (
      <AppShell user={user} date={today} active="training" title="Training">
        <p className="footnote">Add DATABASE_URL to see your training.</p>
      </AppShell>
    );
  }

  const [sessions, fitbit, healthWorkouts, soreness, body, zoneBounds, goals, exercises, topSets, exerciseGoals, zoneEstimates] = await Promise.all([
    listWorkoutSessions(db, user.name, start, today),
    listFitbitWorkouts(db, user.name, start, today),
    listHealthWorkouts(user.name, start, today),
    listSoreness(db, user.name, addDays(today, -14), today),
    getBodyState(db, user.name, today),
    getZoneBounds(user.name, today),
    getUserGoals(user.name, db),
    listExercises(db, user.name),
    listTopSets(db, user.name),
    listExerciseGoals(db, user.name),
    listZoneEstimates(db, user.name, start, today)
  ]);
  // Lifts & goals: every exercise, most recently logged first, with its best
  // set and its goals' progress.
  const lifts = exercises
    .map((exercise) => {
      const own = topSets.filter((item) => item.exerciseId === exercise.id);
      return {
        exercise,
        best: bestOf(own),
        lastDate: own.at(-1)?.date ?? "",
        goals: exerciseGoals
          .filter((goal) => goal.exerciseId === exercise.id)
          .map((goal) => ({ id: goal.id, label: setLine(goal), progress: goalProgress(goal, own) }))
      };
    })
    // Every lift on the list, so one added by hand shows before its first set.
    .sort((a, b) => b.lastDate.localeCompare(a.lastDate) || a.exercise.name.localeCompare(b.exercise.name));
  const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  // Heart-rate zones: this calendar week's watch workouts so far, and the
  // average week over the 4 full weeks before, ignored recordings left out.
  const zoneWeek = currentWeekToDate(today);
  const ignoredWatch = new Set(fitbit.filter((workout) => workout.ignored).map((workout) => workout.id));
  // Workouts without the watch count with estimated minutes (Dec 13, 2026).
  const watchIn = (from: string, to: string) =>
    [...healthWorkouts, ...zoneEstimates].filter((workout) => workout.day >= from && workout.day <= to && !ignoredWatch.has(workout.id));
  const estimatedThisWeek = zoneEstimates.filter((workout) => workout.day >= zoneWeek.startDate && workout.day <= today);
  const zoneThisWeek = zoneMinutes(watchIn(zoneWeek.startDate, today));
  const pastWeeks = [1, 2, 3, 4].map((ago) => zoneMinutes(watchIn(addDays(zoneWeek.startDate, -7 * ago), addDays(zoneWeek.startDate, -7 * ago + 6))));
  const zoneAverage = Object.fromEntries(
    ZONES.map((zone) => [zone.key, Math.round(pastWeeks.reduce((sum, week) => sum + week[zone.key], 0) / pastWeeks.length)])
  ) as ZoneMinutes;
  const healthById = new Map<string, HealthWorkout>(healthWorkouts.map((workout) => [workout.id, workout]));
  const fitbitById = new Map<string, FitbitWorkout>(fitbit.map((workout) => [workout.id, workout]));

  // The body map reads the body state (soreness, points, days to fresh, why
  // it's out, days since hit), so it agrees with Today and the chat. The owner's
  // own report for today (its id, to undo it) is the one thing the state doesn't keep.
  const stateOf = new Map(body.physical.training.muscles.map((item) => [item.muscle, item]));
  const muscleViews: MuscleView[] = TRACKED_MUSCLES.map((muscle) => {
    const view = muscleWeekOf(sessions, soreness, muscle, today);
    const state = stateOf.get(muscle);
    const load = state ? { points: state.points7, soreness: state.soreness, readyIn: state.readyIn } : view;
    return {
      muscle,
      bucket: bucketOf(load, targetOf(muscle)),
      points: load.points,
      readyIn: load.readyIn,
      fatigue: fatigueLevel(load.soreness),
      level: load.soreness,
      out: state?.out ?? null,
      recentHits: state?.recentHits ?? [],
      today: view.todayReport ? { id: view.todayReport.id, level: view.todayReport.level } : null
    };
  });

  // Recent workouts: every Fitbit workout except unlabeled walks, plus sessions
  // that aren't linked to one (pending or untracked).
  const recent: RecentItem[] = [];
  // No-watch workouts the watch may have recorded after all.
  const questions = sameWorkoutQuestions(sessions, fitbit);
  const asked = new Set([...questions.values()].map((workout) => workout.id));
  // Ignored watch workouts stay out of everything below; "Show" lists them.
  const ignoredWorkouts = fitbit.filter((workout) => workout.ignored);
  for (const workout of fitbit) {
    if (workout.ignored) continue;
    const session = workout.sessionId ? (sessions.find((item) => item.id === workout.sessionId) ?? null) : null;
    if (!session && workout.type === "WALKING") continue;
    const health = healthById.get(workout.id);
    // Other watch workouts that overlap this one without being folded into it.
    const overlaps = fitbit
      .filter((other) => other.id !== workout.id && !other.ignored)
      .filter((other) => isPossibleDuplicate(asRecord(workout), asRecord(other)))
      .map((other) => ({ id: other.id, label: `${other.name.toLowerCase()} at ${formatClock(other.startedAt)}` }));
    recent.push({
      key: workout.id,
      date: workout.day,
      sort: workout.startedAt,
      title: session?.name ?? workout.name,
      detail: [
        formatClock(workout.startedAt),
        session ? WORKOUT_TYPE_LABELS[session.workoutType] : null,
        workout.activeMinutes != null ? `${workout.activeMinutes} min` : null,
        workout.avgHr != null ? `${workout.avgHr} bpm avg` : null,
        session?.rpe != null ? `RPE ${session.rpe}` : null
      ]
        .filter(Boolean)
        .join(" · "),
      zones: health ? zoneMinutes([health]) : null,
      chips: session ? pointChips(session) : [],
      minutes: workout.activeMinutes,
      workoutType: session?.workoutType ?? workoutTypeOf(workout.type),
      session,
      fitbitId: workout.id,
      mergedCount: workout.mergedIds.length,
      overlaps,
      labelPrompt: session || asked.has(workout.id) || !canLabel(workout.type)
        ? null
        : `My ${workout.name.toLowerCase()} on ${formatDay(workout.day)} at ${formatClock(workout.startedAt)} was `,
      status: null,
      sameAs: null
    });
  }
  for (const session of sessions) {
    const recording = questions.get(session.id);
    if (session.healthRecordKey && fitbitById.has(session.healthRecordKey)) continue;
    recent.push({
      key: session.id,
      date: session.date,
      sort: `${session.date}T23:59`,
      title: session.name,
      detail: [
        WORKOUT_TYPE_LABELS[session.workoutType],
        session.durationMin != null ? `${session.durationMin} min` : null,
        session.rpe != null ? `RPE ${session.rpe}` : null
      ]
        .filter(Boolean)
        .join(" · "),
      zones: null,
      chips: pointChips(session),
      minutes: session.durationMin,
      workoutType: session.workoutType,
      session,
      fitbitId: null,
      mergedCount: 0,
      overlaps: [],
      labelPrompt: null,
      status: session.matchStatus === "pending" ? "Waiting for the watch" : recording ? null : "Not on the watch",
      sameAs: recording
        ? {
            id: recording.id,
            label: [`${recording.name} at ${formatClock(recording.startedAt)}`, recording.activeMinutes != null ? `${recording.activeMinutes} min` : null].filter(Boolean).join(", ")
          }
        : null
    });
  }
  recent.sort((a, b) => b.sort.localeCompare(a.sort));
  // The timeline (Nov 22, 2026: one list in place of Last 7 days and the
  // calendar-week Workouts list): a rolling look back for planning, one row
  // per day, newest first, each workout's title and the points it added.
  // Tapping a workout opens its card (watch match, zones, edit). "Earlier"
  // adds 7 days, back to the first logged session.
  const lookback = Array.from({ length: lookbackDays }, (_, index) => addDays(today, -index)).map((date) => ({
    date,
    label: date === today ? "Today" : date === addDays(today, -1) ? "Yesterday" : formatDay(date),
    items: recent.filter((item) => item.date === date)
  }));
  const firstDate = sessions.map((session) => session.date).sort()[0] ?? today;
  const oldestShown = addDays(today, -(lookbackDays - 1));
  const earlierHref = lookbackDays < HISTORY_DAYS && oldestShown > firstDate ? `/training?days=${lookbackDays + LOOKBACK_DAYS}#day-${addDays(oldestShown, -1)}` : null;
  const lookbackTitle = lookbackDays === LOOKBACK_DAYS ? "Last 7 days" : `Last ${lookbackDays} days`;

  // This week's muscles (Dec 9, 2026): every muscle, the one worked longest
  // ago first (never-worked first), each with the days since it was last
  // worked and no points number. Red is not worked yet this calendar week (the
  // owner manages to the week, Dec 10, 2026); ✓ has 2 points this week (a
  // medium session, Dec 2, 2026).
  // A muscle hit hard stays on, done, rather than dropping off.
  const muscleWeek = TRACKED_MUSCLES.map((muscle) => ({
    muscle,
    points: loadOf(sessions, muscle, today).points,
    ago: lastHitAgo(sessions, muscle, today)
  })).sort(
    (a, b) => (b.ago ?? Infinity) - (a.ago ?? Infinity) || TRACKED_MUSCLES.indexOf(a.muscle) - TRACKED_MUSCLES.indexOf(b.muscle)
  );
  const notDone = muscleWeek.filter((item) => item.points < Math.min(DONE_AT, targetOf(item.muscle))).length;

  const split = splitOf(splitKinds(sessions, fitbit, weekStartOf(today), today))
    .filter((entry) => entry.target != null)
    .map((entry) => ({ kind: entry.kind, label: ACTIVITY_LABELS[entry.kind], count: entry.count, target: entry.target! }));

  return (
    <AppShell
      user={user}
      date={today}
      active="training"
      title="Training"
    >

      <section className="card training-split" aria-label="This week since Monday">
        {split.map((entry) => (
          <div key={entry.kind}>
            <strong className={entry.count < entry.target ? "short" : undefined}>
              {entry.count}/{entry.target}
            </strong>
            <span>{entry.label}</span>
          </div>
        ))}
      </section>

      <SwipeGallery labels={["Zones", "Body"]}>
        <ZoneLadder
          week={zoneThisWeek}
          average={zoneAverage}
          bounds={zoneBounds}
          daysDone={zoneWeek.elapsedDays - 1}
          goals={zoneGoalsOf(goals)}
          estimated={estimatedThisWeek.length}
        />
        <section className="card training-week-card" aria-label="Body map">
          <BodyMap muscles={muscleViews} />
        </section>
      </SwipeGallery>

      <section className="card training-missing-block" aria-label="Muscles this week">
        <div className="card-heading">
          <h2 className="card-title">Muscles this week</h2>
          <span className="card-aside">{notDone ? `${notDone} to go` : "All done"}</span>
        </div>
        <div className="missing-pills">
          {muscleWeek.map((item) => {
            const done = item.points >= Math.min(DONE_AT, targetOf(item.muscle));
            const untouched = item.points === 0;
            return (
              <span key={item.muscle} className={[done ? "done" : null, untouched ? "untouched" : null].filter(Boolean).join(" ") || undefined}>
                {item.muscle} <small>{item.ago != null ? lastHitLabel(item.ago) : `${HISTORY_DAYS / 7}w+`}</small>
                {done ? <strong>✓</strong> : null}
              </span>
            );
          })}
        </div>
        <p className="footnote">Days since last worked. Red is not worked yet this week; ✓ has 2 points (groin and hips, 1).</p>
      </section>


      <section className="card training-lookback" aria-label={lookbackTitle} id="workouts">
        <div className="card-heading">
          <h2 className="card-title">{lookbackTitle}</h2>
        </div>
        <ol>
          {lookback.map((day) => (
            <li key={day.date} id={`day-${day.date}`}>
              <span className="training-lookback-day">{day.label}</span>
              <div>
                {day.items.length ? (
                  day.items.map((item) => (
                    <SheetRow
                      key={item.key}
                      title={item.title}
                      summary={
                        <span className="training-lookback-item">
                          <strong>
                            {item.title}
                            {item.labelPrompt ? <em className="training-lookback-tag">Label</em> : null}
                            {item.sameAs ? <em className="training-lookback-tag">Same workout?</em> : null}
                          </strong>
                          {item.chips.length ? <span>{item.chips.join(" · ")}</span> : null}
                          {item.status ? <span>{item.status}</span> : null}
                        </span>
                      }
                    >
                      <div className="training-lookback-body">
                        {item.chips.length || item.status ? <span className="training-workout-detail">{[item.chips.join(" · "), item.status].filter(Boolean).join(" · ")}</span> : null}
                        {item.detail ? <span className="training-workout-detail">{item.detail}</span> : null}
                        {item.zones ? <WorkoutZones minutes={item.zones} /> : null}
                        {item.labelPrompt && item.fitbitId ? (
                          <div className="training-workout-foot">
                            <LabelButton prompt={item.labelPrompt} workoutId={item.fitbitId} date={item.date} defaultType={item.workoutType} />
                          </div>
                        ) : null}
                        {item.sameAs && item.session ? <SameWorkout sessionId={item.session.id} recording={item.sameAs} /> : null}
                        {item.fitbitId ? <MergeControls id={item.fitbitId} mergedCount={item.mergedCount} overlaps={item.overlaps} /> : null}
                        {item.session ? (
                          <WorkoutEditor
                            id={item.session.id}
                            name={item.session.name}
                            workoutType={item.session.workoutType}
                            muscleGroups={item.session.muscleGroups}
                            muscleIntensity={item.session.muscleIntensity}
                            rpe={item.session.rpe}
                            countsAs={item.session.countsAs ?? null}
                          />
                        ) : null}
                      </div>
                    </SheetRow>
                  ))
                ) : (
                  <p className="rest">{day.date === today ? "Nothing yet" : "Rest"}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
        {earlierHref ? (
          <a className="training-lookback-more" href={earlierHref}>
            Earlier
          </a>
        ) : null}
      </section>

      <section className="card training-lifts" aria-label="Lifts and goals">
        <div className="card-heading">
          <h2 className="card-title">Lifts & goals</h2>
          <span className="card-aside">Tap a lift for its progress</span>
        </div>
        {lifts.length ? (
          <ul className="training-lifts-list">
            {lifts.map(({ exercise, best, goals: targets }) => (
              <li key={exercise.id} id={`lift-${exercise.id}`}>
                <Link className="training-lift-head" href={`/training/lifts/${exercise.id}`}>
                  <span>
                    <strong>{exercise.name}</strong>
                    <small>{exercise.primary.join(", ")}</small>
                  </span>
                  {best ? (
                    <span className="training-lift-best">
                      {best.maxLb != null ? `Max ${best.line}` : best.line} · {shortDate(best.date)}
                      {best.estimatedMax && best.estimatedMax > (best.maxLb ?? 0) ? <small>est. max {best.estimatedMax} lb</small> : null}
                    </span>
                  ) : (
                    <span className="training-lift-best">
                      <small>No top sets yet</small>
                    </span>
                  )}
                </Link>
                {targets.map((goal) => (
                  <p key={goal.id} className={goal.progress.reached ? "training-lift-goal reached" : "training-lift-goal"}>
                    Goal {goal.label}: {goal.progress.line}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        ) : (
          <p className="footnote">Add a lift, or tell the chat a top set (&ldquo;hit 275x3 on squat&rdquo;), to track it here.</p>
        )}
        <AddLift muscles={TRACKED_MUSCLES} />
      </section>

      {ignoredWorkouts.length ? (
        <section className="group" aria-label="Ignored watch workouts">
          <p className="footnote training-ignored-toggle">
            {ignoredWorkouts.length} ignored watch workout{ignoredWorkouts.length === 1 ? "" : "s"} ·{" "}
            <a href={showIgnored ? "/training" : "/training?ignored=1#ignored"}>{showIgnored ? "Hide" : "Show"}</a>
          </p>
          {showIgnored ? (
            <ul className="card training-unlabeled" id="ignored">
              {ignoredWorkouts.map((workout) => (
                <li key={workout.id}>
                  <span>
                    <strong>{workout.name}</strong>
                    <small>
                      {formatDay(workout.day)} · {formatClock(workout.startedAt)}
                      {workout.activeMinutes != null ? ` · ${workout.activeMinutes} min` : ""}
                    </small>
                  </span>
                  <RestoreButton workoutId={workout.id} date={workout.day} />
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </AppShell>
  );
}
