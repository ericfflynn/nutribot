import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCall, guardrailsOf, rulesCall, unlabeledWorkouts, unloggedHabits, weekDaysLeft, type Guardrails } from "@/lib/body-state/call";
import { codeRecap, habitWeek, isRecapDay, recapRange } from "@/lib/body-state/recap";
import type { Habit, HabitLog } from "@/lib/habits";
import type { BodyState } from "@/lib/body-state/types";
import type { WorkoutSession } from "@/lib/workouts";

const TODAY = "2026-11-12";

// Just the parts guardrailsOf reads.
function state(overrides: { phase?: string; severity?: number; readiness?: "normal" | "easy" | "rest"; out?: Record<string, string> } = {}) {
  return {
    meta: { date: TODAY },
    physical: {
      illness: { phase: overrides.phase ?? "well", headline: "Sick, day 2", told: overrides.severity != null ? { severity: overrides.severity } : null },
      sleep: { minutes: 450, status: "good" },
      recovery: { score: 70, headline: "70, green" },
      vitals: { status: "good", headline: "" },
      training: {
        readiness: { level: overrides.readiness ?? "normal", reasons: ["recovery red (20)"] },
        muscles: ["Lats", "Chest", "Quads", "Biceps"].map((muscle) => ({ muscle, out: overrides.out?.[muscle] ?? null })),
        suggested: { name: "Pull day", work: [{ muscle: "Lats", intensity: "hard" }], note: null }
      }
    }
  } as unknown as BodyState;
}

const capOf = (guardrails: Guardrails, muscle: string) => guardrails.muscles.find((item) => item.muscle === muscle)?.max;
const adviceOf = (guardrails: Guardrails, muscle: string) => guardrails.muscles.find((item) => item.muscle === muscle)?.advised;

test("guardrails: sick is a limit; readiness and soreness are advice", () => {
  const sick = guardrailsOf(state({ phase: "sick", severity: 2 }), { sessions: [] });
  assert.equal(sick.rest, true);
  assert.deepEqual(sick.allowedKinds, ["rest", "walk"]);
  const easy = guardrailsOf(state({ readiness: "easy", out: { Chest: "sore" } }), { sessions: [] });
  assert.equal(easy.maxIntensity, "hard");
  assert.equal(easy.advisedIntensity, "medium");
  assert.equal(capOf(easy, "Lats"), "hard");
  assert.equal(adviceOf(easy, "Lats"), "medium");
  assert.equal(capOf(easy, "Chest"), "hard");
  assert.equal(adviceOf(easy, "Chest"), null);
  const rest = guardrailsOf(state({ readiness: "rest" }), { sessions: [] });
  assert.equal(rest.rest, false);
  assert.deepEqual(rest.allowedKinds, ["rest", "walk", "mobility", "cardio", "strength"]);
  assert.match(rest.advice!.join(" "), /Readiness says rest/);
});

test("guardrails: a muscle hit hard this week is advised medium, not capped", () => {
  const hard = { id: "a", date: "2026-11-10", name: "Pull", workoutType: "strength", muscleGroups: ["Lats"], muscleIntensity: {}, rpe: 8 } as unknown as WorkoutSession;
  const guardrails = guardrailsOf(state(), { sessions: [hard] });
  assert.equal(capOf(guardrails, "Lats"), "hard");
  assert.equal(adviceOf(guardrails, "Lats"), "medium");
  assert.equal(adviceOf(guardrails, "Quads"), undefined);
});

test("checkCall: illness limits are enforced, advice isn't", () => {
  const guardrails = guardrailsOf(state({ readiness: "easy", out: { Chest: "sore" } }), { sessions: [] });
  const week = guardrails.weekLeft!.map((day) => ({ day, plan: "Rest" }));
  const strength = (work: { muscle: string; intensity: string }[]) => ({ kind: "strength", work, accessory: [], week }) as never;
  assert.equal(checkCall(strength([{ muscle: "Lats", intensity: "hard" }]), guardrails), null);
  assert.equal(checkCall(strength([{ muscle: "Chest", intensity: "light" }]), guardrails), null);
  assert.match(checkCall(strength([]), guardrails)!, /needs muscles/);
  const mild = guardrailsOf(state({ phase: "sick", severity: 1 }), { sessions: [] });
  assert.match(checkCall(strength([{ muscle: "Lats", intensity: "medium" }]), mild)!, /light at most/);
  const rest = guardrailsOf(state({ phase: "sick", severity: 2 }), { sessions: [] });
  assert.match(checkCall({ kind: "strength", work: [{ muscle: "Lats", intensity: "light" }], accessory: [] } as never, rest)!, /isn't allowed/);
  assert.equal(checkCall({ kind: "walk", work: [], accessory: [], week }, rest), null);
});

test("checkCall: the rest of the week is planned day by day to Sunday", () => {
  assert.deepEqual(weekDaysLeft("2026-11-12"), ["Fri", "Sat", "Sun"]); // a Thursday
  assert.deepEqual(weekDaysLeft("2026-11-15"), []); // Sunday
  const guardrails = guardrailsOf(state(), { sessions: [] });
  const walk = { kind: "walk" as const, work: [], accessory: [] };
  assert.match(checkCall(walk, guardrails)!, /one line each for Fri, Sat, Sun/);
  assert.match(checkCall({ ...walk, week: [{ day: "Sat", plan: "Legs" }] }, guardrails)!, /Fri, Sat, Sun/);
  const full = [{ day: "Fri", plan: "Chest and biceps" }, { day: "Sat", plan: "Rest" }, { day: "Sun", plan: "Calves" }];
  assert.equal(checkCall({ ...walk, week: full }, guardrails), null);
});

test("the rules' call comes from Training's suggestion", () => {
  const call = rulesCall(state(), `${TODAY}T07:00`);
  assert.equal(call.source, "rules");
  assert.equal(call.kind, "strength");
  assert.equal(call.dayType, "Pull day");
});

test("unlabeled workouts: yesterday and today, not logged, ignored or walks", () => {
  const workout = (id: string, day: string, extra: Partial<{ sessionId: string; ignored: boolean; type: string }> = {}) => ({
    id, day, startedAt: `${day}T18:05`, endedAt: `${day}T19:00`, type: extra.type ?? "WEIGHTLIFTING", name: "Weights",
    activeMinutes: 55, avgHr: 120, calories: 400, sessionId: extra.sessionId ?? null, ignored: extra.ignored ?? false, mergedIds: []
  });
  const found = unlabeledWorkouts(
    [
      workout("a", "2026-11-11"),
      workout("b", "2026-11-11", { sessionId: "s1" }),
      workout("c", "2026-11-12", { ignored: true }),
      workout("d", "2026-11-12", { type: "WALKING" }),
      workout("e", "2026-11-10")
    ],
    TODAY
  );
  assert.deepEqual(found, [{ day: "2026-11-11", started: "18:05", name: "Weights", minutes: 55 }]);
});

test("unlogged habits: tracked yesterday with nothing logged", () => {
  const item = (habit: string, outcome: "unknown" | "met" | "used" | "miss-1") => ({ habit, outcome, level: 0, lateMinutes: null });
  const state = { lifestyle: { habits: { yesterday: [item("Drinks", "unknown"), item("Reading", "met"), item("Nicotine", "unknown"), item("Steps", "miss-1")] } } };
  assert.deepEqual(unloggedHabits(state as never), ["Drinks", "Nicotine"]);
});

test("recap: Mondays, covering the calendar week through yesterday", () => {
  assert.equal(isRecapDay("2026-12-07"), true);
  assert.equal(isRecapDay("2026-12-05"), false);
  assert.deepEqual(recapRange("2026-12-07"), { from: "2026-11-30", to: "2026-12-06" });
  assert.deepEqual(recapRange("2026-12-05"), { from: "2026-11-30", to: "2026-12-04" });
});

test("recap: the code writes one from the totals when Claude can't", () => {
  const week = {
    from: "2026-11-30",
    to: "2026-12-06",
    workouts: ["Mon Legs", "Wed Push", "Fri Pull"],
    musclePoints: [
      { muscle: "Quads", points: 4, target: 4 },
      { muscle: "Chest", points: 3, target: 4 },
      { muscle: "Traps", points: 0, target: 4 },
      { muscle: "Calves", points: 0, target: 4 }
    ],
    zones: [{ zone: "moderate", minutes: 140, goal: 150 }],
    weight: { first: { day: "2026-12-01", pounds: 181 }, last: { day: "2026-12-05", pounds: 180.4 }, weekBefore: { day: "2026-11-28", pounds: 181.6 } },
    habits: [{ name: "Alcohol", week: "7 drinks over 2 days" }],
    journal: []
  };
  assert.equal(
    codeRecap(week),
    "3 logged sessions last week. Quads reached 4 points. Traps and Calves got nothing. Cardio: moderate 140 of 150 min. Weight 180.4 lb, from 181.6 the week before. Habits: Alcohol 7 drinks over 2 days."
  );
  assert.equal(codeRecap({ ...week, workouts: [], musclePoints: [], zones: [], weight: null, habits: [] }), "No logged sessions last week. No muscle reached 4 points.");
});

test("recap: each habit's week, with days not logged called out", () => {
  // Made-up habits and logs.
  const base: Habit = { id: "h-drinks", name: "Alcohol", description: null, measure: "count", unit: "drinks", direction: "limit", scaleGuide: null, goal: 1, bands: null, cutoff: null, cutoffWeeknights: false, days: null, active: true };
  const vape: Habit = { ...base, id: "h-vape", name: "Vaping", measure: "intensity", unit: null, goal: 0 };
  const log = (habit: Habit, date: string, amount: number): HabitLog => ({ id: `${habit.id}-${date}-${amount}`, habitId: habit.id, date, amount, details: null, startedAt: null, endedAt: null, createdAt: `${date} 20:00` });
  const days = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"];
  const drinkLogs = [log(base, days[0], 0), log(base, days[1], 0), log(base, days[2], 0), log(base, days[3], 0), log(base, days[4], 3), log(base, days[5], 2), log(base, days[5], 2)];
  assert.equal(habitWeek(base, drinkLogs, days[0], days[6]), "7 drinks over 2 days; 1 day not logged");
  const vapeLogs = days.map((date, index) => log(vape, date, index % 3 === 0 ? 1 : 0));
  assert.equal(habitWeek(vape, vapeLogs, days[0], days[6]), "used on 3 of 7 days");
  assert.equal(habitWeek(base, [], days[0], days[0]), "none; 1 day not logged");
});
