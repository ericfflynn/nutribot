"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  deleteWorkoutSessionAction,
  ignoreWorkoutAction,
  labelWorkoutAction,
  mergeWorkoutsAction,
  sameWorkoutAction,
  separateWorkoutAction,
  updateWorkoutSessionAction
} from "./actions";
import { BottomSheet } from "./bottom-sheet";
import { openChat } from "./chat-sheet";
import {
  INTENSITIES,
  INTENSITY_RULES,
  MUSCLE_GROUPS,
  MUSCLES,
  WORKOUT_TYPES,
  WORKOUT_TYPE_LABELS,
  ACTIVITY_LABELS,
  TAG_KINDS,
  defaultTags,
  type TagKind,
  currentMuscles,
  groupOf,
  intensityFromRpe,
  type Intensity,
  type MuscleGroup,
  type MuscleIntensity,
  type MuscleName,
  type WorkoutType
} from "@/lib/workouts";

// The editor's type picker, for real fixes ("that was a run"). Labeling
// doesn't ask: the muscles decide whether a workout counts as strength,
// mobility or both. A mix of everything is "Mixed / other".
const TYPE_OPTION_LABELS: Partial<Record<WorkoutType, string>> = {
  other: "Mixed / other",
  class: "Class (spin, aerobics)"
};

function TypeSelect({ value, onChange }: { value: WorkoutType; onChange: (next: WorkoutType) => void }) {
  return (
    <label className="workout-editor-field">
      <span>Type</span>
      <select value={value} onChange={(event) => onChange(event.target.value as WorkoutType)}>
        {WORKOUT_TYPES.map((type) => (
          <option key={type} value={type}>
            {TYPE_OPTION_LABELS[type] ?? WORKOUT_TYPE_LABELS[type]}
          </option>
        ))}
      </select>
    </label>
  );
}

// Labels an unlabeled watch workout: describe it in chat (opens with a
// sentence ready to finish), or pick muscles (optional) and effort right
// here. The type is what the watch's type most likely is (`defaultType`);
// the editor can change it later.
export function LabelButton({
  prompt,
  workoutId,
  date,
  defaultType,
  open = false
}: {
  prompt: string;
  workoutId: string;
  date: string;
  defaultType: WorkoutType;
  // Start on the picker, not the buttons.
  open?: boolean;
}) {
  const router = useRouter();
  const [picking, setPicking] = useState(open);
  const [muscles, setMuscles] = useState<MuscleName[]>([]);
  const [intensity, setIntensity] = useState<MuscleIntensity>({});
  const [effort, setEffort] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    const result = await labelWorkoutAction(workoutId, date, {
      workoutType: defaultType,
      muscleGroups: muscles,
      muscleIntensity: intensity,
      rpe: effort === "" ? null : Number(effort)
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? "Couldn't save that.");
      return;
    }
    setPicking(false);
    router.refresh();
  }

  async function ignore() {
    setBusy(true);
    const result = await ignoreWorkoutAction(workoutId, date, true);
    setBusy(false);
    if (result.ok) router.refresh();
    else setError(result.error ?? "Couldn't ignore that.");
  }

  if (!picking) {
    return (
      <span className="label-actions">
        <button type="button" className="pill-button" data-sheet-expand onClick={() => setPicking(true)}>
          Label
        </button>
        <button type="button" className="pill-button" onClick={() => openChat(prompt)}>
          Chat
        </button>
        <button type="button" className="text-button label-ignore" disabled={busy} onClick={ignore}>
          Ignore
        </button>
        {error ? <span className="workout-editor-error">{error}</span> : null}
      </span>
    );
  }
  return (
    <div className="workout-editor label-picker">
      <MusclePicker value={muscles} onChange={setMuscles} />
      <label className="workout-editor-field">
        <span>RPE</span>
        <select value={effort} onChange={(event) => setEffort(event.target.value)}>
          <option value="">Not set</option>
          {Array.from({ length: 10 }, (_, index) => index + 1).map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>
      <IntensityPicker names={muscles} rpe={effort === "" ? null : Number(effort)} value={intensity} onChange={setIntensity} />
      {error ? <p className="workout-editor-error">{error}</p> : null}
      <div className="workout-editor-actions">
        <span className="workout-editor-spacer" />
        <button type="button" className="button secondary compact" disabled={busy} onClick={() => setPicking(false)}>
          Cancel
        </button>
        <button type="button" className="button compact" disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

// The Label shortcut on Today's timeline (Dec 30, 2026): the same picker as
// Training's, in a sheet. Saving refreshes the page, which drops the button.
export function TimelineLabel({ title, ...label }: { title: string; prompt: string; workoutId: string; date: string; defaultType: WorkoutType }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="timeline-label">
      <button type="button" className="pill-button" onClick={() => setOpen(true)}>
        Label
      </button>
      {open ? (
        <BottomSheet title={title} onClose={() => setOpen(false)}>
          <LabelButton {...label} open />
        </BottomSheet>
      ) : null}
    </span>
  );
}

// Group first, then muscles. Tapping a group selects the whole group and
// shows its muscles; picking muscles narrows it, and unpicking the last one
// goes back to the whole group. Tapping the group again clears it.
// What a workout counts as in the week's split. Null follows the type and
// muscles (shown live as the defaults); tapping a chip sets the workout's own
// tags, and at least one stays on.
function CountsAsPicker({
  value,
  workoutType,
  muscleGroups,
  onChange
}: {
  value: TagKind[] | null;
  workoutType: WorkoutType;
  muscleGroups: MuscleName[];
  onChange: (next: TagKind[] | null) => void;
}) {
  const shown = value ?? defaultTags(workoutType, muscleGroups);
  const toggle = (kind: TagKind) => {
    const next = shown.includes(kind) ? shown.filter((item) => item !== kind) : [...shown, kind];
    if (next.length) onChange(TAG_KINDS.filter((item) => next.includes(item)));
  };
  return (
    <fieldset className="workout-editor-groups">
      <legend>Counts as</legend>
      <div className="muscle-row">
        {TAG_KINDS.map((kind) => {
          const on = shown.includes(kind);
          return (
            <button key={kind} type="button" className={on ? "muscle-toggle on" : "muscle-toggle"} aria-pressed={on} onClick={() => toggle(kind)}>
              {ACTIVITY_LABELS[kind]}
            </button>
          );
        })}
      </div>
      <p className="workout-editor-hint">
        {value ? (
          <button type="button" className="text-button" onClick={() => onChange(null)}>
            Use default
          </button>
        ) : (
          "From the type and muscles. Points always come from the muscles."
        )}
      </p>
    </fieldset>
  );
}

export function MusclePicker({ value, onChange }: { value: MuscleName[]; onChange: (next: MuscleName[]) => void }) {
  const active = (group: MuscleGroup) => value.some((name) => groupOf(name) === group);

  function toggleGroup(group: MuscleGroup) {
    onChange(active(group) ? value.filter((name) => groupOf(name) !== group) : [...value, group]);
  }

  function toggleMuscle(muscle: MuscleName) {
    const group = groupOf(muscle);
    if (value.includes(muscle)) {
      const rest = value.filter((name) => name !== muscle);
      onChange(rest.some((name) => groupOf(name) === group) ? rest : [...rest, group]);
    } else {
      onChange([...value.filter((name) => name !== group), muscle]);
    }
  }

  const open = MUSCLE_GROUPS.filter((group) => active(group) && MUSCLES[group].length);

  return (
    <fieldset className="workout-editor-groups">
      <legend>Muscles</legend>
      <div className="muscle-row">
        {MUSCLE_GROUPS.map((group) => {
          const on = active(group);
          return (
            <button
              key={group}
              type="button"
              className={on ? "muscle-toggle on" : "muscle-toggle"}
              aria-pressed={on}
              onClick={() => toggleGroup(group)}
            >
              {group}
            </button>
          );
        })}
      </div>
      {open.map((group) => (
        <div key={group} className="muscle-subgroup">
          <span>{value.includes(group) ? `${group}: whole group, or pick` : `${group}:`}</span>
          <div className="muscle-row">
            {MUSCLES[group].map((muscle: MuscleName) => {
              const on = value.includes(muscle);
              return (
                <button
                  key={muscle}
                  type="button"
                  className={on ? "muscle-toggle small on" : "muscle-toggle small"}
                  aria-pressed={on}
                  onClick={() => toggleMuscle(muscle)}
                >
                  {muscle}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </fieldset>
  );
}

// Light, medium or hard for each picked group or muscle. The highlighted one
// is what counts; until one is tapped it follows the RPE. Tapping the picked
// one again goes back to the RPE.
export function IntensityPicker({
  names,
  rpe,
  value,
  onChange
}: {
  names: MuscleName[];
  rpe: number | null;
  value: MuscleIntensity;
  onChange: (next: MuscleIntensity) => void;
}) {
  if (!names.length) return null;
  const fromRpe = intensityFromRpe(rpe);

  function pick(name: MuscleName, intensity: Intensity) {
    const next = { ...value };
    if (next[name] === intensity) delete next[name];
    else next[name] = intensity;
    onChange(next);
  }

  return (
    <fieldset className="workout-editor-groups">
      <legend>Intensity</legend>
      {names.map((name) => {
        const current = value[name] ?? fromRpe;
        return (
          <div key={name} className="intensity-row">
            <span>
              {name}
              {value[name] ? null : <small> from RPE</small>}
            </span>
            <div className="intensity-options" role="group" aria-label={`${name} intensity`}>
              {INTENSITIES.map((intensity) => (
                <button
                  key={intensity}
                  type="button"
                  className={`intensity-option level-${INTENSITIES.indexOf(intensity) + 1}${current === intensity ? " on" : ""}`}
                  aria-pressed={current === intensity}
                  onClick={() => pick(name, intensity)}
                >
                  {INTENSITY_RULES[intensity].label}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}

// An ignored watch workout, listed under "Show ignored": put it back.
export function RestoreButton({ workoutId, date }: { workoutId: string; date: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="text-button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const result = await ignoreWorkoutAction(workoutId, date, false);
        setBusy(false);
        if (result.ok) router.refresh();
      }}
    >
      Restore
    </button>
  );
}

// Logged as no watch, but a recording fits it: Yes makes the watch the source,
// No counts both.
export function SameWorkout({ sessionId, recording }: { sessionId: string; recording: { id: string; label: string } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(same: boolean) {
    setBusy(true);
    setError(null);
    const result = await sameWorkoutAction(sessionId, recording.id, same);
    setBusy(false);
    if (!result.ok) setError(result.error || "Something went wrong.");
    else router.refresh();
  }

  return (
    <div className="same-workout">
      <span>Same workout? {recording.label}</span>
      <button type="button" className="pill-button primary" disabled={busy} onClick={() => answer(true)}>
        Yes
      </button>
      <button type="button" className="pill-button" disabled={busy} onClick={() => answer(false)}>
        No
      </button>
      {error ? <p className="workout-editor-error">{error}</p> : null}
    </div>
  );
}

// Duplicate watch recordings: split a combined workout, or merge one that
// overlaps another.
export function MergeControls({
  id,
  mergedCount,
  overlaps
}: {
  id: string;
  mergedCount: number;
  overlaps: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<{ ok: boolean; error?: string }>) {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (!result.ok) setError(result.error || "Something went wrong.");
    else router.refresh();
  }

  if (!mergedCount && !overlaps.length) return null;
  return (
    <div className="merge-controls">
      {mergedCount ? (
        <div>
          <span>Combined from {mergedCount + 1} watch recordings</span>
          <button type="button" className="text-button" disabled={busy} onClick={() => run(() => separateWorkoutAction(id))}>
            Separate
          </button>
        </div>
      ) : null}
      {overlaps.map((overlap) => (
        <div key={overlap.id}>
          <span>Overlaps {overlap.label}</span>
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => run(() => mergeWorkoutsAction(id, overlap.id))}
          >
            Merge
          </button>
        </div>
      ))}
      {error ? <p className="workout-editor-error">{error}</p> : null}
    </div>
  );
}

export function WorkoutEditor({
  id,
  name,
  workoutType,
  muscleGroups,
  muscleIntensity,
  rpe,
  countsAs = null
}: {
  id: string;
  name: string;
  workoutType: WorkoutType;
  muscleGroups: MuscleName[];
  muscleIntensity: MuscleIntensity;
  rpe: number | null;
  countsAs?: TagKind[] | null;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(name);
  const [draftType, setDraftType] = useState<WorkoutType>(workoutType);
  // Old names (Mid Chest, Abs) open as what they count as now.
  const current = currentMuscles(muscleGroups, muscleIntensity);
  const [groups, setGroups] = useState<MuscleName[]>(current.muscleGroups);
  const [intensity, setIntensity] = useState<MuscleIntensity>(current.muscleIntensity);
  const [effort, setEffort] = useState(rpe == null ? "" : String(rpe));
  const [tags, setTags] = useState<TagKind[] | null>(countsAs);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setDraftName(name);
    setDraftType(workoutType);
    setGroups(current.muscleGroups);
    setIntensity(current.muscleIntensity);
    setEffort(rpe == null ? "" : String(rpe));
    setTags(countsAs);
    setConfirmDelete(false);
    setError(null);
  }

  async function run(action: () => Promise<{ ok: boolean; error?: string }>) {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    if (!result.ok) {
      setError(result.error || "Something went wrong.");
      return;
    }
    setEditing(false);
    router.refresh();
  }

  if (!editing) {
    return (
      <button
        type="button"
        className="text-button workout-edit-toggle"
        data-sheet-expand
        onClick={() => {
          reset();
          setEditing(true);
        }}
      >
        Edit
      </button>
    );
  }

  return (
    <div className="workout-editor">
      <label className="workout-editor-field">
        <span>Name</span>
        <input value={draftName} onChange={(event) => setDraftName(event.target.value)} />
      </label>
      <TypeSelect value={draftType} onChange={setDraftType} />
      <MusclePicker value={groups} onChange={setGroups} />
      <label className="workout-editor-field">
        <span>RPE</span>
        <select value={effort} onChange={(event) => setEffort(event.target.value)}>
          <option value="">Not set</option>
          {Array.from({ length: 10 }, (_, index) => index + 1).map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>
      <IntensityPicker names={groups} rpe={effort === "" ? null : Number(effort)} value={intensity} onChange={setIntensity} />
      <CountsAsPicker value={tags} workoutType={draftType} muscleGroups={groups} onChange={setTags} />
      {error ? <p className="workout-editor-error">{error}</p> : null}
      <div className="workout-editor-actions">
        <button
          type="button"
          className="button danger compact"
          disabled={busy}
          onClick={() => (confirmDelete ? run(() => deleteWorkoutSessionAction(id)) : setConfirmDelete(true))}
        >
          {confirmDelete ? "Confirm delete" : "Delete"}
        </button>
        <span className="workout-editor-spacer" />
        <button type="button" className="button secondary compact" disabled={busy} onClick={() => setEditing(false)}>
          Cancel
        </button>
        <button
          type="button"
          className="button compact"
          disabled={busy}
          onClick={() =>
            run(() =>
              updateWorkoutSessionAction(id, {
                name: draftName,
                workoutType: draftType,
                muscleGroups: groups,
                muscleIntensity: intensity,
                rpe: effort === "" ? null : Number(effort),
                countsAs: tags
              })
            )
          }
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}
