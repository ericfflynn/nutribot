import assert from "node:assert/strict";
import { test } from "node:test";
import { dayLine } from "@/lib/body-state/last-days";
import type { BodyState } from "@/lib/body-state/types";
import type { WorkoutSession } from "@/lib/workouts";

// Only the fields dayLine reads; synthetic values.
function state(parts: {
  sleep?: number | null;
  recovery?: number | null;
  strainYesterday?: number | null;
  fuelYesterday?: { calories: number; caloriesTarget: number; proteinG: number; proteinTarget: number; waterOz: number | null; waterTarget: number } | null;
  habitsYesterday?: { habit: string; outcome: string }[];
  mood?: { value: number; date: string } | null;
}) {
  return {
    physical: {
      sleep: { minutes: parts.sleep ?? null },
      recovery: { score: parts.recovery ?? null },
      load: { strainYesterday: parts.strainYesterday ?? null },
      fuel: { yesterday: parts.fuelYesterday ?? null }
    },
    lifestyle: { habits: { yesterday: parts.habitsYesterday ?? [] } },
    mental: { mood: { mood: parts.mood ?? null } }
  } as unknown as BodyState;
}

const session = { date: "2026-03-03", name: "Push", rpe: 8 } as WorkoutSession;

test("last days: a full day reads from its own state and the next day's", () => {
  const day = state({ sleep: 452, recovery: 64, mood: { value: 3, date: "2026-03-03" } });
  const next = state({
    strainYesterday: 12.34,
    fuelYesterday: { calories: 2150, caloriesTarget: 2400, proteinG: 140, proteinTarget: 180, waterOz: 80, waterTarget: 100 },
    habitsYesterday: [
      { habit: "Reading", outcome: "met" },
      { habit: "Screens", outcome: "unknown" }
    ]
  });
  assert.equal(
    dayLine("2026-03-03", day, next, [session], "Push day, hard"),
    "Tue 2026-03-03: sleep 7h 32m · recovery 64 · strain 12.3 · trained: Push (RPE 8) · 2150 of 2400 kcal, protein 140 of 180 g · water 80 of 100 oz · habits: Reading met · mood 3 · your call: Push day, hard"
  );
});

test("last days: missing states and an old mood rating are left out", () => {
  const day = state({ sleep: 400, mood: { value: 4, date: "2026-03-01" } });
  assert.equal(dayLine("2026-03-03", day, null, [], null), "Tue 2026-03-03: sleep 6h 40m · no workout logged");
  assert.equal(dayLine("2026-03-03", null, state({}), [], null), "Tue 2026-03-03: no workout logged · no meals logged");
});
