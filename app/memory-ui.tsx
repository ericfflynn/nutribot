"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { dropExerciseGoalAction, saveMemoryAction } from "./actions";
import { MEMORY_AREAS, type Memory, type MemoryArea, type MemoryKind, type MemoryStatus } from "@/lib/memories-core";

// The Memories page (docs/dreaming.md#the-memory-page), option C of the
// mockup (https://claude.ai/artifact/STzPnQFKT2gbFVZusLj6aA): one row per
// kind with its count, opening in place; a memory opens in a sheet to edit,
// mark over, or delete. Whatever is saved here is the owner's (told), and
// dreaming won't change it.

// Kinds by how long they last: facts never fade, preferences last until
// changed, goals until reached, patterns until the data stops showing them,
// situations until they're over.
export const KIND_ORDER: MemoryKind[] = ["fact", "preference", "goal", "pattern", "situation"];

const KIND_TITLES: Record<MemoryKind, string> = {
  fact: "Facts",
  preference: "Preferences",
  goal: "Goals",
  pattern: "Patterns",
  situation: "Going on now"
};

const KIND_NAMES: Record<MemoryKind, string> = {
  fact: "Fact",
  preference: "Preference",
  goal: "Goal",
  pattern: "Pattern",
  situation: "Going on now"
};

// What marking a memory done means for its kind.
const DONE_LABELS: Record<MemoryKind, string> = {
  fact: "Not true",
  preference: "Not true",
  goal: "Reached",
  pattern: "Not true",
  situation: "Over"
};

const AREA_LABELS: Record<MemoryArea, string> = {
  "physical.training": "Training",
  "physical.sleep": "Sleep",
  "physical.recovery": "Recovery",
  "physical.fuel": "Food",
  "physical.ailments": "Injuries & illness",
  "mental.mood": "Mood",
  "lifestyle.career": "Work",
  "lifestyle.relationships": "Relationships",
  "lifestyle.habits": "Habits",
  chat: "How the chat talks to you"
};

// Areas a new memory of each kind starts with.
const DEFAULT_AREAS: Record<MemoryKind, MemoryArea[]> = {
  fact: ["lifestyle.relationships"],
  preference: ["chat"],
  goal: ["physical.training"],
  pattern: ["lifestyle.habits"],
  situation: ["mental.mood"]
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(date: string) {
  const [, month, day] = date.split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}`;
}

// "Training, Food · you told me · Nov 26"
function metaLine(memory: Memory) {
  return [
    memory.areas.map((area) => AREA_LABELS[area]).join(", ") || null,
    memory.told ? "you told me" : "from chat",
    memory.followUpOn && memory.status === "active" ? `check back ${shortDate(memory.followUpOn)}` : shortDate(memory.createdAt)
  ]
    .filter(Boolean)
    .join(" · ");
}

// A workout goal (an exercise goal, lib/exercises.ts) as the page shows it.
export type WorkoutGoal = { id: string; title: string; progress: string; reached: boolean };

type Sheet = { mode: "view"; memory: Memory } | { mode: "edit"; memory: Memory } | { mode: "add" } | { mode: "workout"; goal: WorkoutGoal } | null;

type GroupKey = MemoryKind | "workout" | "past";

export function MemoriesView({ live, past, workoutGoals }: { live: Memory[]; past: Memory[]; workoutGoals: WorkoutGoal[] }) {
  const [open, setOpen] = useState<Partial<Record<GroupKey, boolean>>>({});
  const [sheet, setSheet] = useState<Sheet>(null);
  const toggle = (key: GroupKey) => setOpen((current) => ({ ...current, [key]: !current[key] }));

  return (
    <>
      <div className="memories-groups">
        <button type="button" className="memories-add" aria-label="Add a memory" onClick={() => setSheet({ mode: "add" })}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        {KIND_ORDER.map((kind) => (
          <Group
            key={kind}
            title={KIND_TITLES[kind]}
            items={live.filter((memory) => memory.kind === kind).map((memory) => ({ id: memory.id, label: memory.content }))}
            open={!!open[kind]}
            onToggle={() => toggle(kind)}
            onPick={(id) => setSheet({ mode: "view", memory: live.find((memory) => memory.id === id)! })}
          />
        ))}
        <Group
          title="Workout goals"
          items={workoutGoals.map((goal) => ({ id: goal.id, label: goal.title }))}
          open={!!open.workout}
          onToggle={() => toggle("workout")}
          onPick={(id) => setSheet({ mode: "workout", goal: workoutGoals.find((goal) => goal.id === id)! })}
        />
        {past.length ? (
          <Group
            title="Over or deleted"
            muted
            items={past.map((memory) => ({ id: memory.id, label: memory.content }))}
            open={!!open.past}
            onToggle={() => toggle("past")}
            onPick={(id) => setSheet({ mode: "view", memory: past.find((memory) => memory.id === id)! })}
          />
        ) : null}
      </div>
      {sheet ? <MemorySheet sheet={sheet} onChange={setSheet} /> : null}
    </>
  );
}

function Group({
  title,
  items,
  open,
  muted = false,
  onToggle,
  onPick
}: {
  title: string;
  items: { id: string; label: string }[];
  open: boolean;
  muted?: boolean;
  onToggle: () => void;
  onPick: (id: string) => void;
}) {
  const expanded = open && items.length > 0;
  return (
    <section className={muted ? "memories-group muted" : "memories-group"} aria-label={title}>
      <button type="button" className="memories-group-head" onClick={onToggle} aria-expanded={expanded} disabled={!items.length}>
        <span className={expanded ? "memories-count open" : "memories-count"}>{items.length}</span>
        <strong>{title}</strong>
        {items.length ? <Chevron className={expanded ? "open" : undefined} /> : null}
      </button>
      {expanded ? (
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <button type="button" className="memories-item" onClick={() => onPick(item.id)}>
                <span>{item.label}</span>
                <Chevron />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

// The bottom sheet: a memory's details and actions, or the editor.
function MemorySheet({ sheet, onChange }: { sheet: NonNullable<Sheet>; onChange: (next: Sheet) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const close = () => onChange(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onChange(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onChange]);

  async function setStatus(memory: Memory, status: MemoryStatus) {
    setBusy(true);
    setError(null);
    const result = await saveMemoryAction(memory.id, { kind: memory.kind, content: memory.content, areas: memory.areas, followUpOn: memory.followUpOn, status });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    close();
    router.refresh();
  }

  return (
    <div className="memory-sheet-backdrop" onClick={close}>
      <section className="memory-sheet" role="dialog" aria-modal="true" aria-label="Memory" onClick={(event) => event.stopPropagation()}>
        <span className="memory-sheet-grabber" aria-hidden="true" />
        {sheet.mode === "workout" ? (
          <>
            <div className="memory-sheet-top">
              <span>Workout goal</span>
              <button type="button" className="text-button" onClick={close}>
                Done
              </button>
            </div>
            <p className="memory-sheet-text">{sheet.goal.title}</p>
            <p className="memory-sheet-meta">{sheet.goal.progress[0].toUpperCase() + sheet.goal.progress.slice(1)}. Log top sets in chat.</p>
            {error ? <p className="workout-editor-error">{error}</p> : null}
            <div className="memory-sheet-actions single">
              <button
                type="button"
                className="delete"
                disabled={busy}
                onClick={async () => {
                  if (!confirmDelete) return setConfirmDelete(true);
                  setBusy(true);
                  const result = await dropExerciseGoalAction(sheet.goal.id);
                  setBusy(false);
                  if (!result.ok) return setError(result.error);
                  close();
                  router.refresh();
                }}
              >
                {confirmDelete ? "Sure?" : "Drop goal"}
              </button>
            </div>
          </>
        ) : sheet.mode === "view" ? (
          <>
            <div className="memory-sheet-top">
              <span>{KIND_NAMES[sheet.memory.kind]}</span>
              <button type="button" className="text-button" onClick={close}>
                Done
              </button>
            </div>
            <p className="memory-sheet-text">{sheet.memory.content}</p>
            <p className="memory-sheet-meta">{metaLine(sheet.memory)}</p>
            {error ? <p className="workout-editor-error">{error}</p> : null}
            {sheet.memory.status === "active" ? (
              <div className="memory-sheet-actions">
                <button type="button" className="edit" disabled={busy} onClick={() => onChange({ mode: "edit", memory: sheet.memory })}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 20h4L19 9l-4-4L4 16v4z" />
                  </svg>
                  Edit
                </button>
                <button type="button" disabled={busy} onClick={() => setStatus(sheet.memory, "resolved")}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M5 12l5 5L19 7" />
                  </svg>
                  {DONE_LABELS[sheet.memory.kind]}
                </button>
                <button
                  type="button"
                  className="delete"
                  disabled={busy}
                  onClick={() => (confirmDelete ? setStatus(sheet.memory, "forgotten") : setConfirmDelete(true))}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13" />
                  </svg>
                  {confirmDelete ? "Sure?" : "Delete"}
                </button>
              </div>
            ) : (
              <div className="memory-sheet-actions single">
                <button type="button" className="edit" disabled={busy} onClick={() => setStatus(sheet.memory, "active")}>
                  Bring it back
                </button>
              </div>
            )}
          </>
        ) : (
          <Editor
            id={sheet.mode === "edit" ? sheet.memory.id : null}
            initial={
              sheet.mode === "edit"
                ? { kind: sheet.memory.kind, content: sheet.memory.content, areas: sheet.memory.areas, followUpOn: sheet.memory.followUpOn }
                : { kind: "fact", content: "", areas: DEFAULT_AREAS.fact, followUpOn: null }
            }
            onCancel={() => (sheet.mode === "edit" ? onChange({ mode: "view", memory: sheet.memory }) : close())}
            onSaved={close}
          />
        )}
      </section>
    </div>
  );
}

type Draft = { kind: MemoryKind; content: string; areas: MemoryArea[]; followUpOn: string | null };

function Editor({ id, initial, onCancel, onSaved }: { id: string | null; initial: Draft; onCancel: () => void; onSaved: () => void }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    const result = await saveMemoryAction(id, { ...draft, followUpOn: draft.followUpOn || null, status: "active" });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    onSaved();
    router.refresh();
  }

  const toggleArea = (area: MemoryArea) =>
    setDraft((current) => ({
      ...current,
      areas: current.areas.includes(area) ? current.areas.filter((item) => item !== area) : [...current.areas, area]
    }));

  return (
    <div className="memory-editor">
      <div className="memory-sheet-top">
        <button type="button" className="text-button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <span>{id ? "Edit memory" : "New memory"}</span>
        <button type="button" className="text-button strong" onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
      <GrowingTextarea value={draft.content} onChange={(content) => setDraft({ ...draft, content })} />
      <div className="memory-chips" role="radiogroup" aria-label="Kind">
        {KIND_ORDER.map((kind) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={draft.kind === kind}
            className={draft.kind === kind ? "on" : undefined}
            onClick={() => {
              // A new memory still on its kind's default areas takes the new kind's.
              const untouched = draft.areas.join() === DEFAULT_AREAS[draft.kind].join();
              setDraft({ ...draft, kind, areas: !id && untouched ? DEFAULT_AREAS[kind] : draft.areas });
            }}
          >
            {KIND_NAMES[kind]}
          </button>
        ))}
      </div>
      <fieldset className="memory-areas">
        <legend>Where it matters</legend>
        <div className="memory-chips">
          {MEMORY_AREAS.map((area) => (
            <button
              key={area}
              type="button"
              aria-pressed={draft.areas.includes(area)}
              className={draft.areas.includes(area) ? "on" : undefined}
              onClick={() => toggleArea(area)}
            >
              {AREA_LABELS[area]}
            </button>
          ))}
        </div>
      </fieldset>
      {draft.kind === "situation" ? (
        <label className="memory-date">
          <span>Check back on</span>
          <input type="date" value={draft.followUpOn ?? ""} onChange={(event) => setDraft({ ...draft, followUpOn: event.target.value || null })} />
        </label>
      ) : null}
      {error ? <p className="workout-editor-error">{error}</p> : null}
    </div>
  );
}

// A text box as tall as its text, so a long memory reads whole on a phone.
function GrowingTextarea({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea ref={ref} rows={2} value={value} aria-label="Memory" placeholder="Something to remember" onChange={(event) => onChange(event.target.value)} />
  );
}

function Chevron({ className }: { className?: string }) {
  return (
    <svg className={className ? `memories-chevron ${className}` : "memories-chevron"} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}
