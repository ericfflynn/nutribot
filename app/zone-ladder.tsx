"use client";

// Training's heart-rate zones card. Picked Nov 10, 2026 as a ladder (mockup
// C1 at https://claude.ai/artifact/6PidsVehLUnoXyuHDydcA4); made concise Nov
// 13, 2026 (https://claude.ai/artifact/3FZGayqyayLU6Yu3ntEn2e): one line per
// zone, peak down to light, with this week's minutes as a bar to the goal and
// the pace. Tapping a zone shows its bpm range and the usual week. Red text
// only for behind pace. "Edit goals" sets the weekly goals (Nov 22, 2026).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveZoneGoalsAction } from "./actions";
import { ZONES, zonePace, type ZoneBounds, type ZoneGoals, type ZoneKey, type ZoneMinutes } from "@/lib/health/zone-core";

function rangeOf(bounds: ZoneBounds, key: ZoneKey) {
  if (key === "light") return `under ${bounds.moderate.min} bpm`;
  if (key === "peak") return `${bounds.peak.min}+ bpm`;
  return `${bounds[key].min}–${bounds[key].max} bpm`;
}

export function ZoneLadder({
  week,
  average,
  bounds,
  daysDone,
  goals,
  estimated = []
}: {
  week: ZoneMinutes;
  average: ZoneMinutes | null; // per week over the 4 full weeks before; null without them
  bounds: ZoneBounds | null;
  daysDone: number; // days of this week already over
  goals: ZoneGoals; // the owner's weekly goals; light has none
  // This week's workouts without the watch, counted with estimated minutes.
  estimated?: { name: string; day: string; minutes: number; basis: string }[];
}) {
  const [open, setOpen] = useState<ZoneKey | null>(null);
  const [editing, setEditing] = useState(false);
  const rows = [...ZONES].reverse();
  return (
    <section className="card" aria-label="Heart-rate zones">
      <div className="card-heading">
        <h2 className="card-title">Heart-rate zones</h2>
        <span className="card-aside">
          <button type="button" className="text-button" onClick={() => setEditing(!editing)} aria-expanded={editing}>
            {editing ? "Cancel" : "Edit goals"}
          </button>
        </span>
      </div>
      {editing ? <ZoneGoalsForm goals={goals} onDone={() => setEditing(false)} /> : null}
      <div className="zone-list">
        {rows.map((zone) => {
          const goal = goals[zone.key];
          const minutes = week[zone.key];
          const usual = average?.[zone.key] ?? null;
          const scale = goal || Math.max(minutes, Math.round((usual ?? minutes) * 1.3), 1);
          const pace = goal == null ? null : zonePace(minutes, goal, daysDone);
          const status = !pace ? "no goal" : pace.status === "done" ? "done" : pace.status === "behind" ? `${pace.behind} behind` : "on pace";
          const detail = [bounds ? rangeOf(bounds, zone.key) : null, usual != null ? `usually ${usual} a week` : null].filter(Boolean).join(" · ");
          const isOpen = open === zone.key;
          return (
            <button
              key={zone.key}
              type="button"
              className={`zone-line ${zone.key}`}
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : zone.key)}
            >
              <span className="zone-line-row">
                <span className="zone-name">
                  <span className="zone-dot" aria-hidden="true" />
                  {zone.label}
                </span>
                <span className="zone-bar" role="img" aria-label={`${minutes} of ${goal ?? "no goal"} minutes`}>
                  <span className="zone-fill" style={{ width: `${Math.min(100, (minutes / scale) * 100)}%` }} />
                </span>
                <span className="zone-minutes">
                  <strong>{minutes}</strong>
                  <span>{goal != null ? `/${goal}` : " min"}</span>
                </span>
                <span className={`zone-status${pace?.status === "behind" ? " behind" : pace?.status === "done" ? " done" : ""}`}>{status}</span>
              </span>
              {isOpen && detail ? <span className="zone-detail">{detail}</span> : null}
            </button>
          );
        })}
      </div>
      {estimated.length ? (
        <p className="footnote zone-estimated">
          Includes estimates for {estimated.length === 1 ? "a workout" : `${estimated.length} workouts`} without the watch:{" "}
          {estimated.map((item) => `${item.name} (${item.minutes} min moderate and up)`).join(", ")}. {estimated[0].basis}
        </p>
      ) : null}
    </section>
  );
}

// The weekly goals, minutes per zone. Light has no goal.
function ZoneGoalsForm({ goals, onDone }: { goals: ZoneGoals; onDone: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="zone-goals-form"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        startTransition(async () => {
          const result = await saveZoneGoalsAction(form);
          if (!result.ok) return setError(result.error);
          onDone();
          router.refresh();
        });
      }}
    >
      {(["peak", "vigorous", "moderate"] as const).map((key) => (
        <label key={key}>
          <span>{ZONES.find((zone) => zone.key === key)!.label}</span>
          <input name={key} type="number" inputMode="numeric" min="0" max="900" step="1" defaultValue={goals[key] ?? 0} required />
          <small>min a week</small>
        </label>
      ))}
      {error ? <p className="form-error">{error}</p> : null}
      <button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save goals"}
      </button>
    </form>
  );
}

// A workout's minutes per zone as one stacked bar in the same ramp, with the
// numbers under it (Recent workouts cards; option D1 on the same canvas).
export function WorkoutZones({ minutes }: { minutes: ZoneMinutes }) {
  const total = ZONES.reduce((sum, zone) => sum + minutes[zone.key], 0);
  if (!total) return null;
  const shown = ZONES.filter((zone) => minutes[zone.key] > 0);
  // One column per zone, as wide as its minutes (never narrower than its
  // label), so each label sits under its own piece of the bar (Dec 25, 2026).
  return (
    <div
      className="workout-zones"
      role="img"
      aria-label={shown.map((zone) => `${zone.label} ${minutes[zone.key]}`).join(", ") + " minutes"}
      style={{ gridTemplateColumns: shown.map((zone) => `minmax(min-content, ${minutes[zone.key]}fr)`).join(" ") }}
    >
      {shown.map((zone) => (
        <div key={zone.key} className="workout-zones-col">
          <span className={`workout-zones-piece ${zone.key}`} />
          <span>{zone.label}</span>
          <strong>{minutes[zone.key]} min</strong>
        </div>
      ))}
    </div>
  );
}
