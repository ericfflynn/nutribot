"use client";

// The lift page's forms (Dec 10, 2026): log, fix or delete a top set and set,
// change or drop the goal by hand. The chat does the same; this is the manual
// way in every record needs.
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { createLiftAction, deleteTopSetAction, saveLiftGoalAction, saveTopSetAction } from "./actions";
import { EXERCISE_MEASURES, MEASURE_LABELS, scoreOf, type ExerciseMeasure } from "@/lib/exercises-core";

export type LiftAmounts = { weightLb: number | null; reps: number | null; sets: number; seconds: number | null };

const STEP: Record<"weightLb" | "reps" | "sets" | "seconds", number> = { weightLb: 5, reps: 1, sets: 1, seconds: 5 };

function Stepper({
  label,
  value,
  step,
  unit,
  min,
  onChange
}: {
  label: string;
  value: number | null;
  step: number;
  unit: string;
  min: number;
  onChange: (next: number | null) => void;
}) {
  return (
    <div className="lift-field">
      <span>{label}</span>
      <span className="lift-stepper">
        <button type="button" aria-label={`Less ${label.toLowerCase()}`} onClick={() => onChange(Math.max(min, (value ?? min) - step))}>
          −
        </button>
        <input
          aria-label={label}
          inputMode="decimal"
          value={value ?? ""}
          onChange={(event) => {
            const next = event.target.value.trim();
            onChange(next === "" || !Number.isFinite(Number(next)) ? null : Number(next));
          }}
        />
        <small>{unit}</small>
        <button type="button" aria-label={`More ${label.toLowerCase()}`} onClick={() => onChange((value ?? 0) + step)}>
          +
        </button>
      </span>
    </div>
  );
}

// The steppers an exercise's measure needs: weight and reps, reps, or seconds; and sets.
function AmountFields({ measure, value, onChange }: { measure: ExerciseMeasure; value: LiftAmounts; onChange: (next: LiftAmounts) => void }) {
  const set = (key: keyof LiftAmounts) => (next: number | null) => onChange({ ...value, [key]: key === "sets" ? (next ?? 1) : next });
  return (
    <>
      {measure === "weight_reps" || (measure === "hold" && value.weightLb != null) ? (
        <Stepper label="Weight" value={value.weightLb} step={STEP.weightLb} unit="lb" min={0} onChange={set("weightLb")} />
      ) : null}
      {measure === "hold" ? (
        <Stepper label="Seconds" value={value.seconds} step={STEP.seconds} unit="s" min={1} onChange={set("seconds")} />
      ) : (
        <Stepper label="Reps" value={value.reps} step={STEP.reps} unit="" min={1} onChange={set("reps")} />
      )}
      <Stepper label="Sets" value={value.sets} step={STEP.sets} unit="" min={1} onChange={set("sets")} />
    </>
  );
}

// What the numbers come to on the page's scale: "Est. max 263", "60 s".
export function scoreLabel(measure: ExerciseMeasure, value: number | null) {
  if (value == null) return null;
  return measure === "weight_reps" ? `Est. max ${value}` : measure === "hold" ? `${value} s` : `${value} reps`;
}

function FormFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="lift-form">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

export function TopSetForm({
  exerciseId,
  measure,
  today,
  best,
  topSetId = null,
  initial,
  onClose
}: {
  exerciseId: string;
  measure: ExerciseMeasure;
  today: string;
  best: number | null; // the best score so far, for the preview
  topSetId?: string | null;
  initial: LiftAmounts & { date: string; note: string | null };
  onClose: (message?: string) => void;
}) {
  const router = useRouter();
  const [amounts, setAmounts] = useState<LiftAmounts>({ weightLb: initial.weightLb, reps: initial.reps, sets: initial.sets, seconds: initial.seconds });
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState(initial.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = { ...amounts, reps: measure === "hold" ? null : amounts.reps, seconds: measure === "hold" ? amounts.seconds : null };
  const score = scoreOf(clean);
  const preview = scoreLabel(measure, score);

  async function save() {
    setBusy(true);
    setError(null);
    const result = await saveTopSetAction(exerciseId, topSetId, { ...clean, date, note: note.trim() || null });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't save that.");
      return;
    }
    router.refresh();
    const news = [
      result.reached?.length ? `Goal reached: ${result.reached.join(", ")}!` : null,
      result.prs?.length ? `New best: ${result.prs.join(", ")}.` : null
    ].filter(Boolean);
    onClose(news.join(" ") || "Saved.");
  }

  async function remove() {
    if (!topSetId) return;
    setBusy(true);
    const result = await deleteTopSetAction(exerciseId, topSetId);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't delete that.");
      return;
    }
    router.refresh();
    onClose("Deleted.");
  }

  return (
    <FormFrame title={topSetId ? "Edit top set" : "Log top set"}>
      <label className="lift-field">
        <span>Date</span>
        <input type="date" value={date} max={today} onChange={(event) => setDate(event.target.value)} />
      </label>
      <AmountFields measure={measure} value={amounts} onChange={setAmounts} />
      <label className="lift-field">
        <span>Note</span>
        <input value={note} placeholder="Optional" maxLength={200} onChange={(event) => setNote(event.target.value)} />
      </label>
      {preview ? (
        <p className={best != null && score != null && score > best ? "lift-form-preview better" : "lift-form-preview"}>
          {preview}
          {best != null && score != null && score > best ? ": a new best" : ""}
        </p>
      ) : null}
      {error ? <p className="workout-editor-error">{error}</p> : null}
      <div className="lift-form-actions">
        {topSetId ? (
          <button type="button" className="text-button lift-danger" disabled={busy} onClick={remove}>
            Delete
          </button>
        ) : null}
        <span className="workout-editor-spacer" />
        <button type="button" className="button secondary compact" disabled={busy} onClick={() => onClose()}>
          Cancel
        </button>
        <button type="button" className="button compact" disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </FormFrame>
  );
}

export function GoalForm({
  exerciseId,
  measure,
  goalId,
  initial,
  best,
  onClose
}: {
  exerciseId: string;
  measure: ExerciseMeasure;
  goalId: string | null;
  initial: LiftAmounts;
  best: number | null;
  onClose: (message?: string) => void;
}) {
  const router = useRouter();
  const [amounts, setAmounts] = useState<LiftAmounts>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = { ...amounts, reps: measure === "hold" ? null : amounts.reps, seconds: measure === "hold" ? amounts.seconds : null };
  const target = scoreOf(clean);

  async function submit(input: LiftAmounts | "drop") {
    setBusy(true);
    setError(null);
    const result = await saveLiftGoalAction(exerciseId, goalId, input);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't save that.");
      return;
    }
    router.refresh();
    onClose(input === "drop" ? "Goal dropped." : result.reached ? "A logged set already meets it: goal reached." : "Goal saved.");
  }

  return (
    <FormFrame title={goalId ? "Change goal" : "Set a goal"}>
      <AmountFields measure={measure} value={amounts} onChange={setAmounts} />
      {target != null && best != null ? (
        <p className="lift-form-preview">
          {scoreLabel(measure, target)}. You&rsquo;re at {best} ({Math.min(100, Math.round((best / target) * 100))}%).
        </p>
      ) : null}
      {goalId ? <p className="footnote">The old goal stays in the history.</p> : null}
      {error ? <p className="workout-editor-error">{error}</p> : null}
      <div className="lift-form-actions">
        {goalId ? (
          <button type="button" className="text-button lift-danger" disabled={busy} onClick={() => submit("drop")}>
            Drop goal
          </button>
        ) : null}
        <span className="workout-editor-spacer" />
        <button type="button" className="button secondary compact" disabled={busy} onClick={() => onClose()}>
          Cancel
        </button>
        <button type="button" className="button compact" disabled={busy} onClick={() => submit(clean)}>
          {busy ? "Saving…" : "Save goal"}
        </button>
      </div>
    </FormFrame>
  );
}

// "Log top set" and "Set/Edit goal" under the chart, each opening its form.
export function LiftActions({
  exerciseId,
  measure,
  today,
  best,
  last,
  goal
}: {
  exerciseId: string;
  measure: ExerciseMeasure;
  today: string;
  best: number | null;
  last: LiftAmounts | null; // the newest top set, to start the form from
  goal: (LiftAmounts & { id: string }) | null;
}) {
  const [open, setOpen] = useState<"set" | "goal" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const close = (text?: string) => {
    setOpen(null);
    setMessage(text ?? null);
  };
  const start: LiftAmounts = last ?? { weightLb: measure === "weight_reps" ? 135 : null, reps: measure === "hold" ? null : 5, sets: 1, seconds: measure === "hold" ? 30 : null };
  return (
    <div className="lift-actions">
      {open == null ? (
        <div className="lift-action-buttons">
          <button type="button" className="button" onClick={() => (setOpen("set"), setMessage(null))}>
            Log top set
          </button>
          <button type="button" className="button secondary" onClick={() => (setOpen("goal"), setMessage(null))}>
            {goal ? "Edit goal" : "Set a goal"}
          </button>
        </div>
      ) : null}
      {message ? <p className="lift-message">{message}</p> : null}
      {open === "set" ? (
        <TopSetForm exerciseId={exerciseId} measure={measure} today={today} best={best} initial={{ ...start, date: today, note: null }} onClose={close} />
      ) : null}
      {open === "goal" ? (
        <GoalForm
          exerciseId={exerciseId}
          measure={measure}
          goalId={goal?.id ?? null}
          initial={goal ?? { ...start, weightLb: start.weightLb != null ? start.weightLb + 10 : null }}
          best={best}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

// A top set in the list: tap to edit or delete it.
export function TopSetRow({
  exerciseId,
  measure,
  today,
  id,
  title,
  detail,
  aside,
  initial
}: {
  exerciseId: string;
  measure: ExerciseMeasure;
  today: string;
  id: string;
  title: string;
  detail: string;
  aside: string | null;
  initial: LiftAmounts & { date: string; note: string | null };
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <li>
        <TopSetForm exerciseId={exerciseId} measure={measure} today={today} best={null} topSetId={id} initial={initial} onClose={() => setEditing(false)} />
      </li>
    );
  }
  return (
    <li>
      <button type="button" className="lift-row" onClick={() => setEditing(true)}>
        <span>
          <strong>{title}</strong>
          <small>{detail}</small>
        </span>
        {aside ? <small>{aside}</small> : null}
      </button>
    </li>
  );
}

function MuscleChips({ muscles, value, max, onChange }: { muscles: readonly string[]; value: string[]; max: number; onChange: (next: string[]) => void }) {
  return (
    <div className="muscle-row">
      {muscles.map((muscle) => {
        const on = value.includes(muscle);
        return (
          <button
            key={muscle}
            type="button"
            className={on ? "muscle-toggle small on" : "muscle-toggle small"}
            aria-pressed={on}
            disabled={!on && value.length >= max}
            onClick={() => onChange(on ? value.filter((item) => item !== muscle) : [...value, muscle])}
          >
            {muscle}
          </button>
        );
      })}
    </div>
  );
}

// Training's Add lift: a new exercise by hand (name, how it's measured, its
// muscles), then straight to its page to log a top set or set a goal.
export function AddLift({ muscles }: { muscles: readonly string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [measure, setMeasure] = useState<ExerciseMeasure>("weight_reps");
  const [primary, setPrimary] = useState<string[]>([]);
  const [secondary, setSecondary] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="text-button lift-add" onClick={() => setOpen(true)}>
        + Add lift
      </button>
    );
  }

  async function save() {
    setBusy(true);
    setError(null);
    const result = await createLiftAction({ name, measure, primary, secondary });
    setBusy(false);
    if (!result.ok || !result.id) {
      setError(result.error ?? "Couldn't add that.");
      return;
    }
    router.push(`/training/lifts/${result.id}`);
  }

  return (
    <FormFrame title="Add lift">
      <label className="lift-field">
        <span>Name</span>
        <input value={name} placeholder="Deadlift" maxLength={60} onChange={(event) => setName(event.target.value)} />
      </label>
      <div className="lift-field">
        <span>Measured by</span>
        <select value={measure} onChange={(event) => setMeasure(event.target.value as ExerciseMeasure)}>
          {EXERCISE_MEASURES.map((item) => (
            <option key={item} value={item}>
              {MEASURE_LABELS[item]}
            </option>
          ))}
        </select>
      </div>
      <div className="lift-muscle-pick">
        <span>Main muscles</span>
        <MuscleChips muscles={muscles} value={primary} max={4} onChange={(next) => (setPrimary(next), setSecondary(secondary.filter((item) => !next.includes(item))))} />
      </div>
      <details className="lift-muscle-pick">
        <summary>Other muscles{secondary.length ? ` (${secondary.length})` : ""}</summary>
        <MuscleChips muscles={muscles.filter((muscle) => !primary.includes(muscle))} value={secondary} max={6} onChange={setSecondary} />
      </details>
      {error ? <p className="workout-editor-error">{error}</p> : null}
      <div className="lift-form-actions">
        <span className="workout-editor-spacer" />
        <button type="button" className="button secondary compact" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button type="button" className="button compact" disabled={busy} onClick={save}>
          {busy ? "Adding…" : "Add"}
        </button>
      </div>
    </FormFrame>
  );
}
