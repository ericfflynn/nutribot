// Trends (Dec 30, 2026): each key metric zoomed out over 1, 3 or 6 months.
// Every point is the 7 days ending on its date, so the latest number is the
// same whichever range is showing. Weeks with too little data are gaps, never
// zeros.
import { addDays, mondayOf } from "./dates";
import { ZONES, type ZoneKey } from "./health/zone-core";

export const TREND_RANGES = [
  { key: "1M", points: 15, step: 2, weeks: 5 },
  { key: "3M", points: 13, step: 7, weeks: 13 },
  { key: "6M", points: 26, step: 7, weeks: 26 }
] as const;
export type TrendRange = (typeof TREND_RANGES)[number]["key"];

export type TrendKey = "protein" | "sleep" | "recovery" | "strain" | "hrv" | "rhr" | "weight";

export type TrendMetric = {
  key: TrendKey;
  label: string;
  unit: string;
  decimals: number;
  // The least the chart's height stands for, so a small wobble stays small.
  minSpan: number;
  // Fewest days with data for a point.
  minDays: number;
  // Joins across gaps: weigh-ins are a few a week at most.
  joinGaps?: boolean;
  // Still adding up today, so its last week ends yesterday.
  runsAllDay?: boolean;
};

export const TREND_METRICS: readonly TrendMetric[] = [
  { key: "protein", label: "Protein", unit: "g", decimals: 0, minSpan: 30, minDays: 3, runsAllDay: true },
  { key: "sleep", label: "Sleep", unit: "%", decimals: 0, minSpan: 10, minDays: 3 },
  { key: "recovery", label: "Recovery", unit: "%", decimals: 0, minSpan: 20, minDays: 3 },
  { key: "strain", label: "Strain", unit: "", decimals: 1, minSpan: 3, minDays: 3, runsAllDay: true },
  { key: "hrv", label: "HRV", unit: "ms", decimals: 0, minSpan: 10, minDays: 3 },
  { key: "rhr", label: "Resting HR", unit: "bpm", decimals: 0, minSpan: 5, minDays: 3 },
  { key: "weight", label: "Weight", unit: "lb", decimals: 1, minSpan: 3, minDays: 1, joinGaps: true }
];

// The days of history the longest range reads, today included.
export const TREND_DAYS = Math.max(...TREND_RANGES.map((range) => (range.points - 1) * range.step)) + 8;

export type TrendPoint = { date: string; value: number | null };
export type Trend = { points: TrendPoint[]; latest: number | null; change: number | null };

export function trendOf(metric: TrendMetric, valueOn: (day: string) => number | null, range: (typeof TREND_RANGES)[number], today: string): Trend {
  const end = metric.runsAllDay ? addDays(today, -1) : today;
  const factor = 10 ** metric.decimals;
  const points = Array.from({ length: range.points }, (_, index) => {
    const date = addDays(end, (index - range.points + 1) * range.step);
    const values = Array.from({ length: 7 }, (_, back) => valueOn(addDays(date, -back))).filter((value): value is number => value != null);
    if (values.length < metric.minDays) return { date, value: null };
    const sum = values.reduce((total, value) => total + value, 0);
    return { date, value: Math.round((sum / values.length) * factor) / factor };
  });
  const known = points.filter((point) => point.value != null);
  // Weight holds at the last weigh-in; anything else with no recent week has no number.
  const latest = metric.joinGaps ? known.at(-1)?.value ?? null : points.at(-1)!.value;
  const change = latest == null || known.length < 2 ? null : Math.round((latest - known[0].value!) * factor) / factor;
  return { points, latest, change };
}

// `goals` follows the points: what the goal averaged over each point's days.
export type MetricTrends = { metric: TrendMetric; ranges: Record<TrendRange, Trend & { goals: TrendPoint[] | null }> };

// Zone minutes go by calendar week, Monday to Sunday, like the goals and
// Training: one total per zone per week, the last being this week so far.
// Weeks before the watch's history are null.
export type ZoneWeeks = { key: ZoneKey; label: string; goal: number | null; weeks: { monday: string; minutes: number | null }[] };

export function zoneWeeksOf(minutesOn: (zone: ZoneKey, day: string) => number, goals: Record<ZoneKey, number | null>, firstDay: string, today: string): ZoneWeeks[] {
  const count = Math.max(...TREND_RANGES.map((range) => range.weeks));
  const mondays = Array.from({ length: count }, (_, index) => addDays(mondayOf(today), (index - count + 1) * 7));
  return ZONES.map((zone) => ({
    key: zone.key,
    label: zone.label,
    // A goal of 0 is no goal.
    goal: goals[zone.key] || null,
    weeks: mondays.map((monday) => ({
      monday,
      minutes: monday < firstDay ? null : Array.from({ length: 7 }, (_, day) => addDays(monday, day)).filter((day) => day <= today).reduce((sum, day) => sum + minutesOn(zone.key, day), 0)
    }))
  }));
}
