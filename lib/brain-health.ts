// The chat brain's read tool for Fitbit data (via Google Health): one line per
// day with sleep, vitals, activity, the app's Sleep / Recovery / Strain scores
// (lib/health/scores.ts) and that day's watch workouts, plus range averages.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { addDays } from "./dates";
import { listHealthDays, listHealthWorkouts, listWeighIns, type HealthDay, type HealthWorkout } from "./health/queries";
import { listZoneEstimates } from "./health/zone-estimate";
import { dayStrain, recoveryScore, sleepScoresFor, workoutStrain, type RecoveryScore, type SleepScore } from "./health/scores";
import { fahrenheitDelta } from "./health/units";
import { listSickDates } from "./body-state/load";
import { getPool } from "./supabase";
import { describeZoneBounds, getZoneBounds, zoneGoalsOf, zoneMinutes } from "./health/zones";
import { getUserGoals } from "./supabase";

export const HEALTH_TOOLS = ["get_health"];

export const HEALTH_PROMPT = `## Health data
- get_health reads their watch data for any range: sleep (duration, stages, bed and wake times), HRV, resting heart rate, SpO2, breathing rate, VO2 max, skin temperature vs baseline, steps, active calories, heart-zone minutes, the app's Sleep, Recovery and Strain scores, and each day's watch workouts. Data starts in late June 2026.
- Use it whenever they ask about sleep, recovery, strain, heart rate, trends or how a day went, and to connect what they ate or did to how they recovered. Pull the range you need; for trends, compare against the averages it returns.
- Heart-rate zones are Fitbit's four: light, moderate, vigorous, peak. Fitbit sets them from heart-rate reserve (moderate from about 40%, vigorous 60%, peak 85%), so the bpm shift a little with resting HR; get_health gives the current bpm. Each workout lists its minutes per zone, and the range's workout totals and the weekly zone goals come at the end; the goals run Monday to Sunday, so for progress pull from this Monday and compare with the share of the week gone; suggest what closes the gap (peak needs hard intervals; peak during lifting counts too). Day "zone min fat burn/cardio/peak" is all-day, the same moderate/vigorous/peak bands. When they talk cardio or zone goals, use these four, not a 5-zone model: moderate is roughly steady aerobic work, vigorous is hard, peak is all-out.
- Workouts done without the watch have estimated zone minutes, worked out by the app from their own watch workouts of the same type at a similar RPE. get_health lists each one as "Estimated, no watch" and counts it in the range's zone totals, as Training and Today do. Their strain is estimated from the same minutes and counts in the day's strain; their calories are estimated the same way and raise the day's calorie target. Say they're estimates when you use them.
- Weight: get_health always ends with every weigh-in of the 12 months up to the range's end, in pounds, whatever the range (they go back to March 2026, before the watch data). They weigh in on a smart scale every week or two, so there's only a reading on days they weighed in. Read the trend over weeks, never one reading, when you weigh calories and protein against it.
- Sleep is dated by the morning they woke up. Today's activity and strain are partial until the day ends.`;

const MAX_DAYS = 366;

function hm(minutes: number) {
  return `${Math.floor(minutes / 60)}h${String(Math.round(minutes % 60)).padStart(2, "0")}m`;
}

function round(value: number, places = 0) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

function describeWorkout(w: HealthWorkout) {
  const strain = workoutStrain(w);
  return [
    w.estimate ? `${w.name} (no watch, estimated)` : `${w.name} ${w.startedAt.slice(11)}`,
    w.activeMinutes != null ? `${w.activeMinutes} min` : null,
    w.distanceMiles ? `${round(w.distanceMiles, 1)} mi` : null,
    w.avgHr != null ? `avg HR ${w.avgHr}` : null,
    w.calories != null ? `${w.calories} kcal` : null,
    strain != null ? `strain ${strain}` : null,
    w.hrModerateMinutes != null
      ? `zones light/moderate/vigorous/peak ${w.hrLightMinutes ?? 0}/${w.hrModerateMinutes ?? 0}/${w.hrVigorousMinutes ?? 0}/${w.hrPeakMinutes ?? 0} min`
      : null
  ]
    .filter(Boolean)
    .join(", ");
}

function describeDay(day: HealthDay, sleep: SleepScore | undefined, recovery: RecoveryScore | undefined, workouts: HealthWorkout[]) {
  const parts: (string | null)[] = [];
  if (day.sleepMinutes != null) {
    const detail = [
      sleep
        ? `sleep score ${sleep.score}: ${sleep.durationPct}% of a ${hm(sleep.need.minutes)} need${
            sleep.need.minutes > sleep.need.baseline
              ? ` (8h${sleep.need.strain ? ` + ${sleep.need.strain}m strain` : ""}${sleep.need.debt ? ` + ${sleep.need.debt}m debt` : ""}${sleep.need.illness ? ` + ${sleep.need.illness}m sick` : ""})`
              : ""
          }, consistency ${sleep.consistency ?? "–"}`
        : null,
      day.bedtime && day.wakeTime ? `bed ${day.bedtime.slice(11)}, wake ${day.wakeTime.slice(11)}` : null,
      day.deepMinutes != null ? `deep ${day.deepMinutes}m` : null,
      day.remMinutes != null ? `REM ${day.remMinutes}m` : null,
      day.lightMinutes != null ? `light ${day.lightMinutes}m` : null,
      day.awakeMinutes != null ? `awake ${day.awakeMinutes}m` : null
    ].filter(Boolean);
    parts.push(`sleep ${hm(day.sleepMinutes)} (${detail.join(", ")})`);
  }
  const strain = dayStrain(day, workouts);
  parts.push(
    recovery ? `recovery ${recovery.score}% ${recovery.band}` : null,
    day.hrvMs != null ? `HRV ${round(day.hrvMs)} ms` : null,
    day.restingHr != null ? `RHR ${day.restingHr}` : null,
    strain != null ? `strain ${strain}` : null,
    day.steps != null ? `${day.steps} steps` : null,
    day.activeKcal != null ? `${round(day.activeKcal)} active kcal` : null,
    day.zoneMinutesFatBurn != null || day.zoneMinutesCardio != null || day.zoneMinutesPeak != null
      ? `zone min fat burn ${day.zoneMinutesFatBurn ?? 0}/cardio ${day.zoneMinutesCardio ?? 0}/peak ${day.zoneMinutesPeak ?? 0}`
      : null,
    day.spo2Pct != null ? `SpO2 ${round(day.spo2Pct, 1)}%` : null,
    day.breathsPerMin != null ? `breathing ${round(day.breathsPerMin, 1)}/min` : null,
    day.vo2Max != null ? `VO2 max ${day.vo2Max}` : null,
    day.sleepTempVsBaselineC != null
      ? `skin temp ${fahrenheitDelta(day.sleepTempVsBaselineC)} vs baseline`
      : null,
    workouts.length ? `workouts: ${workouts.map(describeWorkout).join("; ")}` : null
  );
  return `${day.day}: ${parts.filter(Boolean).join(" · ") || "no data"}`;
}

function average(values: (number | null | undefined)[]) {
  const present = values.filter((value): value is number => value != null);
  return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null;
}

export function healthTools({ userName, today }: { userName: string; today: string }) {
  return [
    tool(
      "get_health",
      `Watch data for a date range (at most ${MAX_DAYS} days), oldest first: one line per day with sleep, vitals, activity, Sleep / Recovery / Strain scores and workouts, then averages over the range.`,
      {
        start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Local date, YYYY-MM-DD."),
        end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Local date, YYYY-MM-DD.")
      },
      async (args) => {
        const end = args.end_date > today ? today : args.end_date;
        if (args.start_date > end || addDays(args.start_date, MAX_DAYS) < end) {
          return {
            content: [{ type: "text" as const, text: `Use a range of at most ${MAX_DAYS} days, start before end.` }],
            isError: true
          };
        }
        // Recovery needs the 30 days before each scored day as its baseline.
        // Sleep need reads the day before's strain and sick days.
        const [allDays, workouts, sickDates, bounds, weighIns, goals, estimated] = await Promise.all([
          listHealthDays(userName, addDays(args.start_date, -31), end),
          listHealthWorkouts(userName, addDays(args.start_date, -1), end),
          listSickDates(getPool()!, userName, addDays(args.start_date, -1), end),
          getZoneBounds(userName, end),
          listWeighIns(userName, addDays(end, -365), end),
          getUserGoals(userName),
          listZoneEstimates(getPool()!, userName, addDays(args.start_date, -1), end)
        ]);
        // In range for the zone totals; the day before too, for its strain.
        const estimates = estimated.filter((w) => w.day >= args.start_date);
        const zoneGoals = zoneGoalsOf(goals);
        const workoutsByDay = new Map<string, HealthWorkout[]>();
        for (const w of [...workouts, ...estimated].reverse()) {
          workoutsByDay.set(w.day, [...(workoutsByDay.get(w.day) ?? []), w]);
        }
        const shown = allDays.map((day) => day.day).filter((day) => day >= args.start_date);
        const sleepByDay = sleepScoresFor(allDays, shown, workoutsByDay, sickDates);
        const recoveryByDay = new Map<string, RecoveryScore>();
        allDays.forEach((day, index) => {
          if (day.hrvMs == null || day.restingHr == null || day.day < args.start_date) return;
          const score = recoveryScore(allDays.slice(0, index + 1), (night) => sleepByDay.get(night)?.score ?? null);
          if (score) recoveryByDay.set(day.day, score);
        });
        const days = allDays.filter((day) => day.day >= args.start_date);
        if (!days.length) {
          return { content: [{ type: "text" as const, text: "No watch data in that range." }] };
        }

        const lines = days.map((day) => describeDay(day, sleepByDay.get(day.day), recoveryByDay.get(day.day), workoutsByDay.get(day.day) ?? []));
        // Today is partial, so it stays out of the averages.
        const full = days.filter((day) => day.day < today);
        const avg = {
          sleep: average(full.map((day) => day.sleepMinutes)),
          recovery: average(full.map((day) => recoveryByDay.get(day.day)?.score)),
          hrv: average(full.map((day) => day.hrvMs)),
          rhr: average(full.map((day) => day.restingHr)),
          strain: average(full.map((day) => dayStrain(day, workoutsByDay.get(day.day)))),
          steps: average(full.map((day) => day.steps))
        };
        // Workouts start the day before the range (for sleep need); count the range's own.
        const inRange = workouts.filter((w) => w.day >= args.start_date);
        const summary = [
          avg.sleep != null ? `sleep ${hm(avg.sleep)}` : null,
          avg.recovery != null ? `recovery ${round(avg.recovery)}%` : null,
          avg.hrv != null ? `HRV ${round(avg.hrv)} ms` : null,
          avg.rhr != null ? `RHR ${round(avg.rhr, 1)}` : null,
          avg.strain != null ? `strain ${round(avg.strain, 1)}` : null,
          avg.steps != null ? `${round(avg.steps)} steps` : null,
          `${inRange.length + estimates.length} workouts`
        ].filter(Boolean);
        lines.push(`Averages over ${full.length} full days: ${summary.join(" · ")}`);
        const zones = zoneMinutes([...inRange, ...estimates]);
        lines.push(
          `Workout minutes by zone over the range: light ${zones.light}, moderate ${zones.moderate}, vigorous ${zones.vigorous}, peak ${zones.peak}. Goals per calendar week (Monday to Sunday, set by the owner): moderate ${zoneGoals.moderate}, vigorous ${zoneGoals.vigorous}, peak ${zoneGoals.peak}`
        );
        for (const estimate of estimates) {
          lines.push(
            `Estimated, no watch: ${estimate.day} ${estimate.name}: moderate ${estimate.hrModerateMinutes}, vigorous ${estimate.hrVigorousMinutes}, peak ${estimate.hrPeakMinutes} min (included above). ${estimate.estimate}`
          );
        }
        if (bounds) lines.push(`Fitbit's zones as of ${end}: ${describeZoneBounds(bounds)}`);
        // Weigh-ins are sparse, so every one of the last 12 months comes
        // along whatever the range: a trend needs more than the range holds.
        lines.push(
          weighIns.length
            ? `Weigh-ins (lb), the 12 months to ${end}: ${weighIns.map((item) => `${item.day} ${item.pounds}`).join(", ")}`
            : "Weigh-ins: none in the 12 months before."
        );
        return { content: [{ type: "text" as const, text: lines.join("\n") }] };
      },
      { annotations: { readOnlyHint: true } }
    )
  ];
}
