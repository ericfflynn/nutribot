import assert from "node:assert/strict";
import { test } from "node:test";
import type { HealthDay } from "@/lib/health/queries";
import { recoveryScore } from "@/lib/health/scores";

// A synthetic month of noisy HRV around 63 ms with two wild nights, resting
// HR 67-69, then the scored day.
function month(today: { hrvMs: number; restingHr: number }): HealthDay[] {
  const hrv = [55, 70, 60, 66, 58, 72, 63, 13, 68, 61, 113, 59, 65, 62, 71, 57, 64, 69, 60, 66, 63, 58, 67, 61, 70, 56, 64, 62, 68, 60];
  const days = hrv.map((value, index) => ({ day: `2026-11-${String(index + 1).padStart(2, "0")}`, hrvMs: value, restingHr: 67 + (index % 3) }));
  return [...days, { day: "2026-12-01", ...today }].map((day) => ({ ...day }) as unknown as HealthDay);
}

const noSleep = () => null;

test("a halved HRV scores red even with outlier nights in the baseline", () => {
  const score = recoveryScore(month({ hrvMs: 28, restingHr: 68 }), noSleep);
  assert.equal(score?.band, "red");
});

test("a low resting HR doesn't make up for a bad HRV", () => {
  const usual = recoveryScore(month({ hrvMs: 40, restingHr: 68 }), noSleep)!.score;
  const lowHr = recoveryScore(month({ hrvMs: 40, restingHr: 60 }), noSleep)!.score;
  assert.equal(lowHr, usual);
});

test("an ordinary morning stays near the green line, a good one is green", () => {
  const ordinary = recoveryScore(month({ hrvMs: 63, restingHr: 68 }), () => 95)!.score;
  assert.ok(ordinary >= 60 && ordinary <= 72, `ordinary ${ordinary}`);
  assert.equal(recoveryScore(month({ hrvMs: 85, restingHr: 63 }), noSleep)?.band, "green");
});
