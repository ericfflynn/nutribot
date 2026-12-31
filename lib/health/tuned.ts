// The owner's own strain and zone minutes for a workout done without the
// watch, in place of the estimate (Dec 30, 2026): set on the chat's workout
// card by how it felt, saved on the workout (workout_sessions.tuned_estimate).
// Whatever isn't set follows the estimate, and strain follows the zones.
import { workoutStrain } from "./scores";
import type { HealthWorkout } from "./queries";
import { ZONES, type ZoneKey, type ZoneMinutes } from "./zone-core";

export type TunedEstimate = { zones?: ZoneMinutes; strain?: number };
export type TunedField = "strain" | ZoneKey;

// The strain curve only approaches 21, so 21 itself has no load behind it.
export const MAX_TUNED_STRAIN = 20.9;
export const MAX_TUNED_MINUTES = 600;

export function cleanTunedValue(field: TunedField, value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return field === "strain" ? Math.min(MAX_TUNED_STRAIN, Math.round(value * 10) / 10) : Math.min(MAX_TUNED_MINUTES, Math.round(value));
}

// The set values over the estimate. All four zones are kept once one is set,
// so they stay put when the estimate moves. Null when nothing differs.
export function tunedFrom(values: Partial<Record<TunedField, unknown>>, estimate: ZoneMinutes): TunedEstimate | null {
  const zones = Object.fromEntries(ZONES.map(({ key }) => [key, cleanTunedValue(key, values[key]) ?? estimate[key]])) as ZoneMinutes;
  const strain = cleanTunedValue("strain", values.strain);
  const tuned: TunedEstimate = {
    ...(ZONES.some(({ key }) => zones[key] !== estimate[key]) ? { zones } : {}),
    ...(strain != null ? { strain } : {})
  };
  return tuned.zones || tuned.strain != null ? tuned : null;
}

// The set values, flat: what tunedFrom takes.
export const tunedValues = (tuned: TunedEstimate | null | undefined): Partial<Record<TunedField, number>> => ({
  ...(tuned?.zones ?? {}),
  ...(tuned?.strain != null ? { strain: tuned.strain } : {})
});

// Checks a stored or submitted value; anything unreadable is no tuning.
export function cleanTuned(value: unknown): TunedEstimate | null {
  if (!value || typeof value !== "object") return null;
  const { zones, strain } = value as { zones?: Record<string, unknown>; strain?: unknown };
  const minutes = zones && typeof zones === "object" ? ZONES.map(({ key }) => [key, cleanTunedValue(key, zones[key])] as const) : [];
  const cleanStrain = cleanTunedValue("strain", strain);
  const tuned: TunedEstimate = {
    ...(minutes.length && minutes.every(([, amount]) => amount != null) ? { zones: Object.fromEntries(minutes) as ZoneMinutes } : {}),
    ...(cleanStrain != null ? { strain: cleanStrain } : {})
  };
  return tuned.zones || tuned.strain != null ? tuned : null;
}

// An estimated workout with the owner's numbers in place.
export function withTuned(workout: HealthWorkout, tuned: TunedEstimate | null | undefined): HealthWorkout {
  if (!tuned) return workout;
  return {
    ...workout,
    ...(tuned.zones
      ? { hrLightMinutes: tuned.zones.light, hrModerateMinutes: tuned.zones.moderate, hrVigorousMinutes: tuned.zones.vigorous, hrPeakMinutes: tuned.zones.peak }
      : {}),
    ...(tuned.strain != null ? { tunedStrain: tuned.strain } : {}),
    tuned: true,
    estimate: `${tuned.zones && tuned.strain != null ? "Strain and zone minutes" : tuned.zones ? "Zone minutes" : "Strain"} set by you. ${workout.estimate ?? ""}`.trim()
  };
}

export const tunedStrainOf = (workout: HealthWorkout, tuned: TunedEstimate | null | undefined) => workoutStrain(withTuned(workout, tuned));
