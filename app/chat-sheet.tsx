"use client";

import Link from "next/link";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { discardDraftAction, newChatAction, saveDraftAction, undoMemoryAction } from "./actions";
import { ChatText } from "./chat-text";
import { TagChip } from "./journal-ui";
import { cleanTunedValue, tunedFrom, tunedStrainOf, tunedValues, type TunedEstimate, type TunedField } from "@/lib/health/tuned";
import { ZONES } from "@/lib/health/zone-core";
import { estimatedWorkout } from "@/lib/health/zone-estimate";
import type { Draft, IgnoreDraft, MealDraft, WorkoutDraft, ZoneGoalsDraft } from "@/lib/brain";
import type { HabitDraft, HabitsDraft, JournalDraft } from "@/lib/brain-checkin";
import type { FeedbackDraft } from "@/lib/feedback";
import type { ProfileDraft } from "@/lib/profile";
import { SECTION_INFO, sectionChanges } from "@/lib/profile-core";
import { ProfilePoints } from "./profile-points";
import type { ExerciseDraft, ExerciseGoalDraft, TopSetDraft } from "@/lib/exercises";
import { MEASURE_LABELS, setLine, type ExerciseFields } from "@/lib/exercises-core";
import type { MemoryNote } from "@/lib/memories";
import { SEVERITY_LABELS, type IllnessDraft } from "@/lib/illness-days";
import type { AilmentDraft, AilmentReport } from "@/lib/ailments";
import { limitsLine, limitsOf, musclesLine, severityLabel } from "@/lib/ailments-core";
import { describeGoal, formatHabitAmount, scaleGuideLines } from "@/lib/habits";
import { recordedRatings } from "@/lib/journal";
import type { ChatMessage } from "@/lib/chat";
import { WORKOUT_TYPE_LABELS, describeMuscles, type FitbitWorkout } from "@/lib/workouts";

const timeFormat = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

function clock(localDateTime: string) {
  return timeFormat.format(new Date(`${localDateTime}:00Z`));
}

function describeWatch(w: FitbitWorkout) {
  const parts = [`${w.name} ${clock(w.startedAt)}–${clock(w.endedAt)}`];
  if (w.activeMinutes != null) parts.push(`${w.activeMinutes} min`);
  if (w.avgHr != null) parts.push(`avg HR ${w.avgHr}`);
  return parts.join(" · ");
}

function dayLabel(date: string, today: string) {
  if (date === today) return null;
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`)
  );
}

// "08:30" as "8:30 AM".
function clockLabel(time: string) {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(
    new Date(`1970-01-01T${time}:00Z`)
  );
}

type DraftHandlers = {
  today: string;
  superseded: boolean;
  onSave: (fitbitWorkoutId?: string | null, tuned?: TunedEstimate | null) => Promise<void>;
  onDiscard: () => Promise<void>;
};

function DraftActions({
  draft,
  superseded,
  busy,
  onSave,
  onDiscard
}: {
  draft: Draft;
  superseded: boolean;
  busy: boolean;
  onSave: () => void;
  onDiscard: () => void;
}) {
  // Drafts that change something saved instead of adding to it.
  const isEdit =
    ((draft.type === "meal" || draft.type === "workout" || draft.type === "journal") && Boolean(draft.edits)) ||
    (draft.type === "habits" && Boolean(draft.replaces_logs?.length));
  if (draft.saved_id) return <p className="draft-status saved">{isEdit ? "Updated" : "Saved"}</p>;
  if (draft.discarded) return <p className="draft-status">Discarded</p>;
  if (superseded) return <p className="draft-status">Revised below</p>;
  return (
    <div className="draft-actions">
      <button type="button" className="draft-discard" onClick={onDiscard} disabled={busy}>
        Discard
      </button>
      <button type="button" className="draft-save" onClick={onSave} disabled={busy}>
        {busy ? "Saving…" : isEdit ? "Update" : "Save"}
      </button>
    </div>
  );
}

function MealCard({ draft, today, superseded, onSave, onDiscard }: { draft: MealDraft } & DraftHandlers) {
  const [busy, setBusy] = useState(false);
  const { estimate } = draft;
  const day = dayLabel(draft.date, today);
  const run = (action: () => Promise<void>) => async () => {
    setBusy(true);
    await action();
    setBusy(false);
  };
  return (
    <div className="draft-card">
      <div className="draft-head">
        <span className="draft-kind">
          {draft.edits ? "Edit · " : ""}
          {draft.meal_type}
          {day ? ` · ${day}` : ""}
          {draft.eaten_at ? ` · ${clockLabel(draft.eaten_at)}` : ""}
        </span>
        <strong>{estimate.calories} cal</strong>
      </div>
      {draft.edits ? (
        <p className="draft-edit-note">
          Replaces your saved {draft.edits.meal_type ?? "meal"}
          {draft.edits.date !== draft.date ? ` on ${dayLabel(draft.edits.date, "") ?? draft.edits.date}` : ""} ·{" "}
          {draft.edits.calories} cal
        </p>
      ) : null}
      <div className="draft-macros">
        <span className="macro-protein">{estimate.protein_g}g protein</span>
        <span className="macro-carbs">{estimate.carbs_g}g carbs</span>
        <span className="macro-fat">{estimate.fat_g}g fat</span>
        {estimate.caffeine_mg ? <span className="macro-extra">{estimate.caffeine_mg} mg caffeine</span> : null}
        {estimate.added_sugar_g ? <span className="macro-extra">{estimate.added_sugar_g}g added sugar</span> : null}
      </div>
      <ul className="draft-items">
        {estimate.items.map((item, index) => (
          <li key={index}>
            <span>
              {item.name}
              {item.assumption ? <small>{item.assumption}</small> : null}
            </span>
            <span>{item.calories} cal</span>
          </li>
        ))}
      </ul>
      {estimate.accuracy_suggestion ? <p className="draft-question">{estimate.accuracy_suggestion}</p> : null}
      <DraftActions
        draft={draft}
        superseded={superseded}
        busy={busy}
        onSave={run(() => onSave())}
        onDiscard={run(onDiscard)}
      />
    </div>
  );
}

// What's typed over an untracked workout's estimate, by field; a field not
// here follows the estimate.
type Tunes = Partial<Record<TunedField, string>>;

const tunesOf = (tuned: TunedEstimate | null | undefined): Tunes =>
  Object.fromEntries(Object.entries(tunedValues(tuned)).map(([field, value]) => [field, String(value)]));

const numbersOf = (tunes: Tunes) =>
  Object.fromEntries(
    Object.entries(tunes).map(([field, typed]) => [field, typed.trim() ? cleanTunedValue(field as TunedField, Number(typed.replace(",", "."))) : null])
  ) as Partial<Record<TunedField, number | null>>;

const TUNE_FIELDS: { key: TunedField; label: string }[] = [{ key: "strain", label: "Strain" }, ...ZONES.map(({ key, label }) => ({ key, label }))];

// Strain and minutes per zone for a workout without the watch: the estimate,
// each number editable by how it felt. Strain follows the zones until it's set.
function EstimateFields({
  draft,
  estimate,
  open,
  values,
  onChange
}: {
  draft: WorkoutDraft;
  estimate: NonNullable<WorkoutDraft["estimate"]>;
  open: boolean;
  values: Tunes;
  onChange: (values: Tunes) => void;
}) {
  const tuned = tunedFrom(numbersOf(values), estimate.zones);
  const workout = estimatedWorkout(
    { id: draft.id, day: draft.date, name: draft.name, rpe: draft.rpe },
    { minutes: estimate.zones, duration: estimate.duration, basis: "" }
  );
  const shown = (field: TunedField) =>
    field === "strain" ? (tunedStrainOf(workout, tuned)?.toFixed(1) ?? "") : String((tuned?.zones ?? estimate.zones)[field]);
  // An emptied or unreadable box goes back to the estimate.
  const settle = (field: TunedField) => {
    if (values[field] === undefined) return;
    const { [field]: typed, ...rest } = values;
    const value = numbersOf({ [field]: typed })[field];
    onChange(value == null ? rest : { ...rest, [field]: field === "strain" ? value.toFixed(1) : String(value) });
  };
  return (
    <div className="draft-estimate">
      <div className="draft-estimate-head">
        <span>
          {tuned ? "Your numbers" : "Estimated"}
          {draft.duration_min ? "" : ` for ${estimate.duration} min, your usual`}
        </span>
        {open && tuned ? (
          <button type="button" className="text-button" onClick={() => onChange({})}>
            Use estimate
          </button>
        ) : null}
      </div>
      <div className="draft-estimate-grid">
        {TUNE_FIELDS.map(({ key, label }) => (
          <label key={key}>
            {open ? (
              <input
                type="text"
                inputMode={key === "strain" ? "decimal" : "numeric"}
                aria-label={key === "strain" ? "Strain" : `${label} minutes`}
                value={values[key] ?? shown(key)}
                onFocus={(event) => event.target.select()}
                onChange={(event) => onChange({ ...values, [key]: event.target.value })}
                onBlur={() => settle(key)}
              />
            ) : (
              <strong>{shown(key)}</strong>
            )}
            <span>{label}</span>
          </label>
        ))}
      </div>
      <p>Zones in minutes</p>
    </div>
  );
}

function WorkoutCard({ draft, today, superseded, onSave, onDiscard }: { draft: WorkoutDraft } & DraftHandlers) {
  const [busy, setBusy] = useState(false);
  // "" means not linked yet; otherwise a Fitbit workout id.
  const [choice, setChoice] = useState(draft.match.match?.id ?? "");
  const [changing, setChanging] = useState(false);
  const [tunes, setTunes] = useState<Tunes>(() => tunesOf(draft.tuned));
  const day = dayLabel(draft.date, today);
  const candidates = [draft.match.match, ...draft.match.alternatives].filter((w): w is FitbitWorkout => Boolean(w));
  const chosen = candidates.find((w) => w.id === choice) ?? null;
  const open = !draft.saved_id && !draft.discarded && !superseded;

  const run = (action: () => Promise<void>) => async () => {
    setBusy(true);
    await action();
    setBusy(false);
  };
  const overridden = choice !== (draft.match.match?.id ?? "");

  return (
    <div className="draft-card">
      <div className="draft-head">
        <span className="draft-kind">
          {draft.edits ? "Edit · " : ""}
          {(WORKOUT_TYPE_LABELS[draft.workout_type] ?? "workout").toLowerCase()}
          {day ? ` · ${day}` : ""}
          {draft.counts_as?.length ? ` · counts as ${draft.counts_as.join(" + ")}` : ""}
        </span>
        <strong>{draft.rpe != null ? `RPE ${draft.rpe}` : "RPE ?"}</strong>
      </div>
      <p className="draft-title">{draft.name}</p>
      {draft.edits ? (
        <p className="draft-edit-note">
          Replaces your saved {draft.edits.name}
          {draft.edits.date !== draft.date ? ` on ${dayLabel(draft.edits.date, "") ?? draft.edits.date}` : ""}
          {draft.edits.durationMin ? ` · ${draft.edits.durationMin} min` : ""}
          {draft.edits.rpe != null ? ` · RPE ${draft.edits.rpe}` : ""}
        </p>
      ) : null}
      <div className="draft-chips">
        {describeMuscles(draft.muscle_groups, draft.muscle_intensity).map((group) => (
          <span key={group}>{group}</span>
        ))}
      </div>
      <div className="draft-watch">
        {draft.untracked ? (
          <span>Not on the watch{draft.duration_min ? ` · ${draft.duration_min} min` : ""}</span>
        ) : chosen ? (
          <span>
            {draft.match.status === "ambiguous" && !overridden ? "Best guess: " : "Matched: "}
            {describeWatch(chosen)}
          </span>
        ) : (
          <span>No watch workout yet. It'll link when the watch syncs.</span>
        )}
        {open && !draft.untracked && candidates.length > 0 ? (
          <button type="button" className="text-button" onClick={() => setChanging((value) => !value)}>
            {changing ? "Done" : "Change"}
          </button>
        ) : null}
      </div>
      {draft.untracked && draft.estimate ? (
        <EstimateFields draft={draft} estimate={draft.estimate} open={open} values={tunes} onChange={setTunes} />
      ) : null}
      {changing && open ? (
        <ul className="draft-picker">
          {candidates.map((w) => (
            <li key={w.id}>
              <label>
                <input type="radio" name={`watch-${draft.id}`} checked={choice === w.id} onChange={() => setChoice(w.id)} />
                {describeWatch(w)}
              </label>
            </li>
          ))}
          <li>
            <label>
              <input type="radio" name={`watch-${draft.id}`} checked={choice === ""} onChange={() => setChoice("")} />
              None of these: link it later
            </label>
          </li>
        </ul>
      ) : null}
      {draft.questions.length ? <p className="draft-question">{draft.questions.join(" ")}</p> : null}
      <DraftActions
        draft={draft}
        superseded={superseded}
        busy={busy}
        onSave={run(() =>
          onSave(overridden ? choice || null : undefined, draft.untracked && draft.estimate ? tunedFrom(numbersOf(tunes), draft.estimate.zones) : undefined)
        )}
        onDiscard={run(onDiscard)}
      />
    </div>
  );
}

// The frame shared by journal and habit cards: a heading, then Save/Discard.
function CheckinCard({
  draft,
  kind,
  aside,
  superseded,
  onSave,
  onDiscard,
  children
}: {
  draft: Draft;
  kind: string;
  aside?: ReactNode;
  children: ReactNode;
} & Omit<DraftHandlers, "today">) {
  const [busy, setBusy] = useState(false);
  const run = (action: () => Promise<void>) => async () => {
    setBusy(true);
    await action();
    setBusy(false);
  };
  return (
    <div className="draft-card">
      <div className="draft-head">
        <span className="draft-kind">{kind}</span>
        {aside ? <strong>{aside}</strong> : null}
      </div>
      {children}
      <DraftActions draft={draft} superseded={superseded} busy={busy} onSave={run(() => onSave())} onDiscard={run(onDiscard)} />
    </div>
  );
}

function timeRange(start: string | null, end: string | null) {
  if (!start && !end) return "";
  const at = (time: string | null) => (time ? clock(`2000-01-01T${time}`) : "?");
  return start && end ? `${at(start)}–${at(end)}` : end ? `until ${at(end)}` : `from ${at(start)}`;
}

// A journal entry the chat offered from conversation: one tap saves it, and
// "Review" opens the full card first.
function JournalOffer({ draft, onSave, onReview }: { draft: JournalDraft; onSave: () => Promise<void>; onReview: () => void }) {
  const [busy, setBusy] = useState(false);
  if (draft.saved_id) return <p className="journal-offer-status">Saved to journal</p>;
  return (
    <div className="journal-offer">
      <button
        type="button"
        className="journal-offer-save"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await onSave();
          setBusy(false);
        }}
      >
        {busy ? "Saving…" : "Save to journal"}
      </button>
      <button type="button" className="text-button" onClick={onReview} disabled={busy}>
        Review
      </button>
    </div>
  );
}

function JournalCard({ draft, today, ...handlers }: { draft: JournalDraft } & DraftHandlers) {
  const [reviewing, setReviewing] = useState(false);
  const day = dayLabel(draft.date, today);
  const ratings = recordedRatings(draft.ratings);
  if (draft.offer && !reviewing) {
    // A passed-over offer just goes away.
    if (draft.discarded || handlers.superseded) return null;
    return <JournalOffer draft={draft} onSave={() => handlers.onSave()} onReview={() => setReviewing(true)} />;
  }
  return (
    <CheckinCard draft={draft} kind={`${draft.edits ? "Edit · " : ""}${draft.kind} journal${day ? ` · ${day}` : ""}`} {...handlers}>
      {draft.edits ? (
        <p className="draft-edit-note">
          Replaces your saved {draft.edits.kind} entry
          {draft.edits.date !== draft.date ? ` from ${dayLabel(draft.edits.date, "") ?? draft.edits.date}` : ""}
        </p>
      ) : null}
      {ratings.length ? (
        <div className="draft-ratings">
          {ratings.map((rating) => (
            <span key={rating.name}>
              {rating.name} <strong>{rating.value}</strong> {rating.label}
            </span>
          ))}
        </div>
      ) : null}
      <p className="draft-body">{draft.body}</p>
      {draft.ailments?.length ? <AilmentLines reports={draft.ailments} /> : null}
      {draft.fine_today ? <p className="draft-edit-note">Feeling fine: the watch's warning is cleared</p> : null}
      {draft.tags.length ? (
        <div className="draft-chips">
          {draft.tags.map((tag) => (
            <TagChip key={tag} tag={tag} />
          ))}
        </div>
      ) : null}
    </CheckinCard>
  );
}

function HabitsCard({ draft, today, ...handlers }: { draft: HabitsDraft } & DraftHandlers) {
  const day = dayLabel(draft.date, today);
  return (
    <CheckinCard draft={draft} kind={`${draft.replaces_logs?.length ? "Edit · " : ""}habits${day ? ` · ${day}` : ""}`} {...handlers}>
      {draft.replaces_logs?.length ? (
        <p className="draft-edit-note">Replaces your saved {draft.replaces_logs.map((log) => log.label).join(", ")}</p>
      ) : null}
      <ul className="draft-items">
        {draft.logs.map((log, index) => (
          <li key={`${log.habitId}-${index}`}>
            <span>
              {log.name}
              {log.details || log.startedAt || log.endedAt ? (
                <small>{[log.details, timeRange(log.startedAt, log.endedAt)].filter(Boolean).join(" · ")}</small>
              ) : null}
            </span>
            <span>{formatHabitAmount(log, log.amount)}</span>
          </li>
        ))}
      </ul>
    </CheckinCard>
  );
}

function HabitCard({ draft, ...handlers }: { draft: HabitDraft } & DraftHandlers) {
  const { habit } = draft;
  const measure = habit.measure === "intensity" ? "Intensity 1–3" : habit.measure === "count" ? `Count of ${habit.unit}` : "Minutes";
  const details = [measure, habit.direction === "limit" ? "less is better" : "more is better"];
  const goal = describeGoal(habit);
  if (goal) details.push(`goal: ${goal.toLowerCase()}`);
  if (!habit.active) details.push("archived");
  return (
    <CheckinCard draft={draft} kind={draft.habit_id ? "change habit" : "new habit"} {...handlers}>
      <p className="draft-title">{habit.name}</p>
      <p className="draft-edit-note">{details.join(" · ")}</p>
      {habit.scaleGuide ? (
        <ul className="draft-items">
          {scaleGuideLines(habit.scaleGuide).map((line) => (
            <li key={line}>
              <span>{line}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </CheckinCard>
  );
}

function IgnoreCard({ draft, ...handlers }: { draft: IgnoreDraft } & DraftHandlers) {
  return (
    <CheckinCard draft={draft} kind={draft.ignored ? "ignore watch workout" : "restore watch workout"} {...handlers}>
      <p className="draft-title">{draft.label}</p>
      <p className="draft-edit-note">{draft.date}</p>
    </CheckinCard>
  );
}

function ZoneGoalsCard({ draft, ...handlers }: { draft: ZoneGoalsDraft } & DraftHandlers) {
  const rows = (["peak", "vigorous", "moderate"] as const).map((key) => ({ key, from: draft.previous[key], to: draft[key] }));
  return (
    <CheckinCard draft={draft} kind="weekly zone goals" {...handlers}>
      <ul className="draft-items">
        {rows.map((row) => (
          <li key={row.key}>
            <span>{row.key[0].toUpperCase() + row.key.slice(1)}</span>
            <span>{row.from === row.to ? `${row.to} min` : `${row.from} → ${row.to} min`}</span>
          </li>
        ))}
      </ul>
      <p className="draft-edit-note">Workout minutes a week, Monday to Sunday</p>
    </CheckinCard>
  );
}

// "Quads, Glutes · Hamstrings, Lower Back", for exercise cards.
function exerciseMuscles(fields: Pick<ExerciseFields, "primary" | "secondary">) {
  return [fields.primary.join(", "), fields.secondary.join(", ")].filter(Boolean).join(" · ");
}

// A change to the exercise list: a new one, changed fields, a merge, a delete.
function ExerciseCard({ draft, ...handlers }: { draft: ExerciseDraft } & DraftHandlers) {
  const name = draft.fields?.name ?? draft.before?.name ?? "";
  const moved = [draft.history.sets ? `${draft.history.sets} top set${draft.history.sets === 1 ? "" : "s"}` : null, draft.history.goals ? `${draft.history.goals} goal${draft.history.goals === 1 ? "" : "s"}` : null]
    .filter(Boolean)
    .join(" and ");
  const kind = { create: "new exercise", update: "change exercise", merge: "merge exercises", delete: "remove exercise" }[draft.action];
  return (
    <CheckinCard draft={draft} kind={kind} {...handlers}>
      {draft.action === "merge" ? (
        <>
          <p className="draft-title">
            {draft.before?.name} → {draft.into?.name}
          </p>
          <p className="draft-body">{moved ? `Moves ${moved}; ` : ""}{draft.before?.name} becomes another name for {draft.into?.name}.</p>
        </>
      ) : draft.action === "delete" ? (
        <>
          <p className="draft-title">{name}</p>
          <p className="draft-body">{moved ? `Archived, keeping its ${moved}.` : "Removed from the list."}</p>
        </>
      ) : draft.fields ? (
        <>
          <p className="draft-title">
            {draft.before && draft.before.name !== draft.fields.name ? `${draft.before.name} → ` : ""}
            {draft.fields.name}
          </p>
          <p className="draft-body">{exerciseMuscles(draft.fields)}</p>
          <p className="draft-edit-note">
            {MEASURE_LABELS[draft.fields.measure]}
            {draft.fields.aliases.length ? ` · also ${draft.fields.aliases.join(", ")}` : ""}
          </p>
        </>
      ) : null}
    </CheckinCard>
  );
}

// "Back Squat · 275 lb × 3", with what it beats when it's a PR.
function TopSetCard({ draft, ...handlers }: { draft: TopSetDraft } & DraftHandlers) {
  const kind = draft.remove ? "remove top set" : draft.edits ? "fix top set" : draft.prs.length ? "top set · PR" : "top set";
  return (
    <CheckinCard draft={draft} kind={kind} {...handlers}>
      <p className="draft-title">
        {draft.exercise_name} · {setLine(draft.set)}
      </p>
      {draft.prs.length ? <p className="draft-body">New best: {draft.prs.join(", ")}</p> : null}
      {draft.reaches?.length ? <p className="draft-body">Reaches your goal: {draft.reaches.join(", ")}</p> : null}
      {draft.new_exercise ? <p className="draft-body">New exercise: {exerciseMuscles(draft.new_exercise)}</p> : null}
      <p className="draft-edit-note">
        {draft.set.date}
        {draft.set.note ? ` · ${draft.set.note}` : ""}
      </p>
    </CheckinCard>
  );
}

function ExerciseGoalCard({ draft, ...handlers }: { draft: ExerciseGoalDraft } & DraftHandlers) {
  const kind = draft.status === "dropped" ? "drop goal" : draft.goal_id ? "change goal" : "new goal";
  return (
    <CheckinCard draft={draft} kind={kind} {...handlers}>
      <p className="draft-title">
        {draft.exercise_name} · {setLine(draft.goal)}
      </p>
      {draft.progress ? <p className="draft-body">{draft.progress[0].toUpperCase() + draft.progress.slice(1)}</p> : null}
      {draft.new_exercise ? <p className="draft-body">New exercise: {exerciseMuscles(draft.new_exercise)}</p> : null}
    </CheckinCard>
  );
}

function FeedbackCard({ draft, ...handlers }: { draft: FeedbackDraft } & DraftHandlers) {
  return (
    <CheckinCard
      draft={draft}
      kind={`${draft.feedback_id ? (draft.status && draft.status !== "open" ? `mark ${draft.status}` : "change") : "app"} ${draft.kind} · ${draft.area}`}
      {...handlers}
    >
      <p className="draft-title">{draft.title}</p>
      <p className="draft-body">{draft.details}</p>
    </CheckinCard>
  );
}

// A proposed profile change: the points that go, struck through, and the
// ones that come in, each under its label (docs/chat-redesign-plan.md, Card A).
function ProfileCard({ draft, ...handlers }: { draft: ProfileDraft } & DraftHandlers) {
  const { removed, added } = sectionChanges(draft.before, draft.after);
  return (
    <CheckinCard draft={draft} kind={`profile · ${SECTION_INFO[draft.section].title}`} aside={draft.before ? "change" : "new"} {...handlers}>
      <p className="draft-edit-note">{draft.reason}</p>
      {removed.length ? <ProfilePoints points={removed} mark="out" /> : null}
      {added.length ? <ProfilePoints points={added} mark="in" /> : null}
    </CheckinCard>
  );
}

// "Right shoulder · new · hurts · Upper body out", "Head cold · day 3 · mild"
function AilmentLines({ reports }: { reports: AilmentReport[] }) {
  return (
    <ul className="draft-ailments">
      {reports.map((report) => {
        const limits = report.new ? limitsLine(limitsOf({ kind: report.kind, muscles: report.new.muscles }, report.severity)) : null;
        const when = report.ailment_id ? `day ${report.day}` : report.day > 1 ? `new, since day ${report.day}` : "new";
        return (
          <li key={report.ailment_id ?? report.name}>
            <strong>{report.name}</strong> · {when} · {severityLabel(report.kind, report.severity).toLowerCase()}
            {report.symptoms.length ? ` · ${report.symptoms.join(", ")}` : ""}
            {limits ? <small>{limits}</small> : null}
          </li>
        );
      })}
    </ul>
  );
}

function AilmentCard({ draft, ...handlers }: { draft: AilmentDraft } & DraftHandlers) {
  const item = draft.ailment;
  const range = item.ended_on ? `${item.started_on} to ${item.ended_on}` : `since ${item.started_on}`;
  return (
    <CheckinCard draft={draft} kind={draft.ailment_id ? (draft.days.length ? `${item.kind} update` : `edit ${item.kind}`) : `new ${item.kind}`} {...handlers}>
      <p className="draft-title">{item.name}</p>
      <p className="draft-edit-note">
        {[range, item.body_parts.join(", "), item.cause ? `cause: ${item.cause}` : null].filter(Boolean).join(" · ")}
      </p>
      {item.kind !== "illness" && item.muscles.length ? <p className="draft-edit-note">Affects {musclesLine(item.muscles)}</p> : null}
      {draft.days.length ? (
        <ul className="draft-items">
          {draft.days.map((day) => (
            <li key={day.date}>
              <span>
                {day.date}
                {day.symptoms.length || day.note ? <small>{[day.symptoms.join(", "), day.note].filter(Boolean).join(" · ")}</small> : null}
              </span>
              <span>{severityLabel(item.kind, day.severity)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {item.note ? <p className="draft-body">{item.note}</p> : null}
    </CheckinCard>
  );
}

function IllnessCard({ draft, ...handlers }: { draft: IllnessDraft } & DraftHandlers) {
  const range = draft.start_date === draft.end_date ? draft.start_date : `${draft.start_date} to ${draft.end_date}`;
  return (
    <CheckinCard draft={draft} kind={draft.severity === 0 ? "feeling better" : "sick day"} {...handlers}>
      <p className="draft-title">{SEVERITY_LABELS[draft.severity]}</p>
      <p className="draft-edit-note">{range}</p>
      {draft.symptoms.length ? <p className="draft-body">{draft.symptoms.join(", ")}</p> : null}
      {draft.note ? <p className="draft-body">{draft.note}</p> : null}
    </CheckinCard>
  );
}

const MEMORY_ACTIONS: Record<MemoryNote["action"], string> = {
  saved: "Remembered",
  updated: "Updated memory",
  resolved: "Memory marked over",
  forgotten: "Forgot"
};

// A memory the reply saved or changed: already done, with Undo.
function MemoryLine({ note, onUndo }: { note: MemoryNote; onUndo: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <p className={`memory-note${note.discarded ? " undone" : ""}`}>
      <span>
        <strong>{MEMORY_ACTIONS[note.action]}:</strong> {note.content}
      </span>
      {note.discarded ? (
        <span className="memory-note-status">Undone</span>
      ) : (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onUndo();
            setBusy(false);
          }}
        >
          Undo
        </button>
      )}
    </p>
  );
}

// Opens the chat sheet from anywhere, optionally with text ready to send.
const OPEN_EVENT = "nutribot:open-chat";
// With send, the text goes straight to the chat (a check-in's quick reply).
export function openChat(text = "", options: { send?: boolean } = {}) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { text, send: options.send ?? false } }));
}

// A button that opens the chat with text ready to send.
export function ChatPromptButton({ prompt, children }: { prompt: string; children: ReactNode }) {
  return (
    <button type="button" className="pill-button" onClick={() => openChat(prompt)}>
      {children}
    </button>
  );
}

// The conversation: thread, draft cards and composer. Used by the floating
// sheet and the Chat tab; both show the same current conversation.
export function ChatThread({
  date,
  today,
  toolbar,
  prefill,
  onLeave
}: {
  date: string;
  today: string;
  // Extra controls for the header row, e.g. the sheet's close button.
  toolbar?: ReactNode;
  // Text to put in the composer; a new object replaces what's there. With
  // send, it's sent as soon as the thread has loaded.
  prefill?: { text: string; send?: boolean };
  // Called when a link leaves the thread (Memories), so the sheet closes.
  onLeave?: () => void;
}) {
  const router = useRouter();
  const [loaded, setLoaded] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const sendingRef = useRef(false);
  // The turn in flight: its message, the newest saved message id before it,
  // and a number that changes once the turn is settled, so a late answer from
  // the POST and one found in the thread can't both land.
  const turnRef = useRef<{ n: number; message: string; afterId: number } | null>(null);
  const turnCount = useRef(0);

  // Looks for the turn's reply in the saved thread. The server finishes and
  // saves a turn even when the phone drops the connection (the app went to the
  // background), so the reply is there once it's done. True once it's shown.
  async function recoverReply(turn: { n: number; message: string; afterId: number }) {
    try {
      const data = await fetch("/api/brain").then((response) => response.json());
      if (!Array.isArray(data.messages)) return false;
      const thread = data.messages as ChatMessage[];
      const sent = thread.findLastIndex((item) => item.role === "user" && item.content === turn.message && Number(item.id) > turn.afterId);
      if (sent < 0 || !thread.slice(sent + 1).some((item) => item.role === "assistant")) return false;
      if (turnRef.current?.n !== turn.n) return true;
      turnRef.current = null;
      setMessages(thread);
      setError(null);
      setSending(false);
      sendingRef.current = false;
      return true;
    } catch {
      return false;
    }
  }

  // Checks the thread every few seconds until the turn is settled (or 6
  // minutes pass): after the app comes back, iOS can leave the dropped request
  // hanging instead of failing it.
  const polling = useRef<Promise<void> | null>(null);
  function pollTurn() {
    polling.current ??= (async () => {
      const deadline = Date.now() + 6 * 60 * 1000;
      while (turnRef.current && Date.now() < deadline) {
        if (await recoverReply(turnRef.current)) break;
        await new Promise((resolve) => setTimeout(resolve, document.visibilityState === "visible" ? 3000 : 10000));
      }
      polling.current = null;
    })();
    return polling.current;
  }

  useEffect(() => {
    const load = () =>
      fetch("/api/brain")
        .then((response) => response.json())
        .then((data) => {
          if (sendingRef.current) return; // a reply is on its way; don't drop it
          if (Array.isArray(data.messages)) setMessages(data.messages);
          else setError(data.error || "Couldn't load the chat.");
          setLoaded(true);
        })
        .catch(() => setError("Couldn't load the chat."));
    void load();
    // The Home Screen app can sit open for hours: reload the thread when it
    // comes back, so cards reflect replies and revisions made elsewhere.
    // Mid-turn, look for the reply instead: it may have come while the app was away.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (turnRef.current) void pollTurn();
      else if (!sendingRef.current) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const sentPrefill = useRef<object | null>(null);
  useEffect(() => {
    if (!prefill) return;
    if (prefill.send) {
      if (loaded && sentPrefill.current !== prefill) {
        sentPrefill.current = prefill;
        void send(prefill.text);
      }
      return;
    }
    setInput(prefill.text);
    inputRef.current?.focus();
    // send is recreated each render; prefill and loaded decide when to run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill, loaded]);

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
  }, [messages, sending]);

  async function send(text?: string) {
    const message = (text ?? input).trim();
    if (!message || sending) return;
    setSending(true);
    sendingRef.current = true;
    setError(null);
    setInput("");
    const afterId = Math.max(0, ...messages.map((item) => Number(item.id)).filter(Number.isFinite));
    const turn = { n: ++turnCount.current, message, afterId };
    turnRef.current = turn;
    const pending: ChatMessage = { id: `pending-${Date.now()}`, role: "user", content: message, drafts: [], createdAt: "" };
    setMessages((current) => [...current, pending]);
    const settled = () => turnRef.current?.n !== turn.n;
    const fail = (text: string) => {
      if (settled()) return;
      turnRef.current = null;
      setMessages((current) => current.filter((item) => item.id !== pending.id));
      setInput(message);
      setError(text);
      setSending(false);
      sendingRef.current = false;
    };

    let response: Response;
    let data: { error?: string; message_id?: string; reply?: string; drafts?: Draft[] };
    try {
      response = await fetch("/api/brain", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, date })
      });
      data = await response.json();
    } catch {
      // The connection dropped, usually because the app went to the
      // background. The turn goes on on the server: wait for it in the thread
      // (a turn runs up to 5 minutes) rather than showing an error.
      await pollTurn();
      fail("Lost the connection before the reply came. Send it again.");
      return;
    }
    if (settled()) return; // already shown from the thread
    if (!response.ok) {
      fail(data.error || "The assistant couldn't answer.");
      return;
    }
    turnRef.current = null;
    setMessages((current) => [
      ...current,
      { id: data.message_id ?? `reply-${Date.now()}`, role: "assistant", content: data.reply ?? "", drafts: data.drafts ?? [], createdAt: "" }
    ]);
    setSending(false);
    sendingRef.current = false;
  }

  async function startNewChat() {
    if (sending) return;
    const result = await newChatAction();
    if (!result.ok) {
      setError("Couldn't start a new chat.");
      return;
    }
    setMessages([]);
    setError(null);
  }

  function replaceDraft(messageId: string, draft: Draft) {
    setMessages((current) =>
      current.map((message) =>
        message.id === messageId
          ? { ...message, drafts: message.drafts.map((item) => (item.id === draft.id ? draft : item)) }
          : message
      )
    );
  }

  // A draft revised in a later reply shows its latest version only there.
  const lastMessageFor = new Map<string, string>();
  for (const message of messages) for (const draft of message.drafts) lastMessageFor.set(draft.id, message.id);

  return (
    <div className="chat-thread-wrap">
      <header className="chat-header">
        <div className="chat-header-actions">
          <button type="button" className="text-button" onClick={startNewChat} disabled={sending || !messages.length}>
            New chat
          </button>
          {/* What the chat knows about them, to read and edit (app/profile). */}
          <Link className="chat-memories" href="/profile" onClick={onLeave}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5" />
            </svg>
            Profile
          </Link>
        </div>
        {toolbar}
      </header>
      <div className="chat-thread" ref={threadRef}>
        {loaded && !messages.length ? (
          <p className="chat-empty">
            Tell me what you ate or trained ("eggs and toast", "chest and tris, hard"), or how your day went. Ask anything else too.
          </p>
        ) : null}
        {messages.map((message) => (
          <div key={message.id} className={`chat-message ${message.role}`}>
            {message.content ? (
              message.role === "assistant" ? (
                <div className="chat-bubble formatted">
                  <ChatText text={message.content} />
                </div>
              ) : (
                <p className="chat-bubble">{message.content}</p>
              )
            ) : null}
            {message.drafts.map((draft) => {
              const superseded = lastMessageFor.get(draft.id) !== message.id;
              // Show only the latest version of a revised draft; the old card's
              // contents (a corrected item) would read as still current.
              if (superseded && !draft.saved_id && draft.type !== "memory") {
                return (
                  <p key={draft.id} className="draft-status draft-revised">
                    {draft.type === "meal" ? `${draft.meal_type} draft` : "Draft"} · revised below
                  </p>
                );
              }
              const handlers: DraftHandlers = {
                today,
                superseded,
                onSave: async (fitbitWorkoutId, tuned) => {
                  const result = await saveDraftAction(message.id, draft.id, fitbitWorkoutId, tuned);
                  if (result.ok) {
                    replaceDraft(message.id, result.draft);
                    router.refresh();
                  } else setError(result.error);
                },
                onDiscard: async () => {
                  const result = await discardDraftAction(message.id, draft.id);
                  if (result.ok) replaceDraft(message.id, result.draft);
                  else setError(result.error);
                }
              };
              switch (draft.type) {
                case "meal":
                  return <MealCard key={draft.id} draft={draft} {...handlers} />;
                case "workout":
                  return <WorkoutCard key={draft.id} draft={draft} {...handlers} />;
                case "journal":
                  return <JournalCard key={draft.id} draft={draft} {...handlers} />;
                case "habits":
                  return <HabitsCard key={draft.id} draft={draft} {...handlers} />;
                case "habit":
                  return <HabitCard key={draft.id} draft={draft} {...handlers} />;
                case "feedback":
                  return <FeedbackCard key={draft.id} draft={draft} {...handlers} />;
                case "profile":
                  return <ProfileCard key={draft.id} draft={draft} {...handlers} />;
                case "exercise":
                  return <ExerciseCard key={draft.id} draft={draft} {...handlers} />;
                case "top_set":
                  return <TopSetCard key={draft.id} draft={draft} {...handlers} />;
                case "exercise_goal":
                  return <ExerciseGoalCard key={draft.id} draft={draft} {...handlers} />;
                case "ignore":
                  return <IgnoreCard key={draft.id} draft={draft} {...handlers} />;
                case "zone_goals":
                  return <ZoneGoalsCard key={draft.id} draft={draft} {...handlers} />;
                case "illness":
                  return <IllnessCard key={draft.id} draft={draft} {...handlers} />;
                case "ailment":
                  return <AilmentCard key={draft.id} draft={draft} {...handlers} />;
                case "memory":
                  return (
                    <MemoryLine
                      key={draft.id}
                      note={draft}
                      onUndo={async () => {
                        const result = await undoMemoryAction(message.id, draft.id);
                        if (result.ok) replaceDraft(message.id, result.draft);
                        else setError(result.error);
                      }}
                    />
                  );
              }
            })}
          </div>
        ))}
        {sending ? <p className="chat-typing">Thinking…</p> : null}
      </div>
      {error ? <p className="chat-error">{error}</p> : null}
      <form
        className="chat-composer"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <textarea
          ref={inputRef}
          value={input}
          placeholder="What did you eat or train?"
          rows={1}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              send();
            }
          }}
        />
        <button type="submit" disabled={sending || !input.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}

// The floating Chat button and the full-screen sheet it opens.
export function ChatSheet({ date, today }: { date: string; today: string }) {
  const [open, setOpen] = useState(false);
  const [prefill, setPrefill] = useState<{ text: string; send?: boolean } | undefined>();

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; send?: boolean }>).detail;
      const text = detail?.text ?? "";
      setOpen(true);
      // Every open sets the prefill afresh: the thread remounts with the sheet,
      // so a stale { send: true } would go out again (the morning journal resent
      // on reopen, Dec 1, 2026).
      setPrefill(text ? { text, send: detail?.send } : undefined);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);

    // iOS Safari ignores overflow: hidden on body, so pin the page in place
    // while the sheet is open and restore the scroll position afterwards.
    const scrollY = window.scrollY;
    const { body } = document;
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";

    // Size the sheet to the visible area so the keyboard doesn't cover the composer.
    const viewport = window.visualViewport;
    const fit = () => {
      if (!viewport) return;
      document.documentElement.style.setProperty("--chat-height", `${viewport.height}px`);
      document.documentElement.style.setProperty("--chat-top", `${viewport.offsetTop}px`);
    };
    fit();
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);

    return () => {
      document.removeEventListener("keydown", onKey);
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      body.style.position = "";
      body.style.top = "";
      body.style.left = "";
      body.style.right = "";
      window.scrollTo(0, scrollY);
    };
  }, [open]);

  return (
    <>
      {open ? null : (
        <button
          type="button"
          className="fab"
          onClick={() => {
            setPrefill(undefined);
            setOpen(true);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 5h16v11H9l-5 4z" />
          </svg>
          Chat
        </button>
      )}
      {open ? (
        <div className="chat-backdrop" onClick={() => setOpen(false)}>
          <section
            className="chat-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Chat"
            onClick={(event) => event.stopPropagation()}
          >
            <ChatThread
              date={date}
              today={today}
              prefill={prefill}
              onLeave={() => setOpen(false)}
              toolbar={
                <button type="button" className="chat-close" aria-label="Close" onClick={() => setOpen(false)}>
                  ✕
                </button>
              }
            />
          </section>
        </div>
      ) : null}
    </>
  );
}
