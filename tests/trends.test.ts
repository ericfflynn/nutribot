import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays } from "@/lib/dates";
import { TREND_DAYS, TREND_METRICS, TREND_RANGES, trendOf, zoneWeeksOf, type TrendKey } from "@/lib/trends";

const TODAY = "2026-12-30";
const metric = (key: TrendKey) => TREND_METRICS.find((item) => item.key === key)!;
const range = (key: string) => TREND_RANGES.find((item) => item.key === key)!;

test("trends: a point is the average of the 7 days ending on it, and the change is last less first", () => {
  // 50 until the last week, 60 through it.
  const trend = trendOf(metric("hrv"), (day) => (day > addDays(TODAY, -7) ? 60 : 50), range("3M"), TODAY);
  assert.equal(trend.points.length, 13);
  assert.equal(trend.points.at(-1)!.date, TODAY);
  assert.equal(trend.latest, 60);
  assert.equal(trend.points.at(-2)!.value, 50);
  assert.equal(trend.change, 10);
});

test("trends: every range ends on the same number", () => {
  const value = (day: string) => Number(day.slice(8));
  const latest = TREND_RANGES.map((item) => trendOf(metric("sleep"), value, item, TODAY).latest);
  assert.equal(new Set(latest).size, 1);
});

test("trends: today is left out while it's still adding up", () => {
  const trend = trendOf(metric("protein"), (day) => (day === TODAY ? 5 : 150), range("1M"), TODAY);
  assert.equal(trend.points.at(-1)!.date, addDays(TODAY, -1));
  assert.equal(trend.latest, 150);
});

test("trends: too few days is a gap, not a zero", () => {
  const trend = trendOf(metric("protein"), (day) => (day >= addDays(TODAY, -2) ? 150 : null), range("3M"), TODAY);
  assert.equal(trend.latest, null);
  assert.equal(trend.change, null);
  assert.ok(trend.points.every((point) => point.value === null));
});

test("trends: zones add up by calendar week, this week so far last", () => {
  // Dec 30, 2026 is a Wednesday: Monday to Wednesday so far.
  const zones = zoneWeeksOf(() => 20, { light: null, moderate: 150, vigorous: 0, peak: 10 }, "2026-12-14", TODAY);
  const moderate = zones.find((zone) => zone.key === "moderate")!;
  assert.equal(moderate.weeks.at(-1)!.monday, "2026-12-28");
  assert.deepEqual(moderate.weeks.slice(-4).map((week) => week.minutes), [null, 140, 140, 60]);
  assert.equal(moderate.goal, 150);
  assert.equal(zones.find((zone) => zone.key === "vigorous")!.goal, null);
  assert.ok(moderate.weeks[0].monday >= addDays(TODAY, -TREND_DAYS));
});

test("trends: weight keeps the last weigh-in", () => {
  const trend = trendOf(metric("weight"), (day) => (day === addDays(TODAY, -20) ? 180.2 : null), range("3M"), TODAY);
  assert.equal(trend.latest, 180.2);
  assert.equal(trend.change, null);
});

test("trends: the longest range fits in the days loaded", () => {
  const seen: string[] = [];
  trendOf(metric("protein"), (day) => (seen.push(day), 1), range("6M"), TODAY);
  assert.ok(seen.sort()[0] >= addDays(TODAY, -TREND_DAYS));
});
