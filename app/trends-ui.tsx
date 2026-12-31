"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { TREND_RANGES, type MetricTrends, type TrendMetric, type TrendPoint, type TrendRange, type ZoneWeeks } from "@/lib/trends";

const shortDate = (date: string) => pointDate.format(new Date(`${date}T00:00:00Z`));
const pointDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// Switches Today between the day and Trends.
export function DayTrendsSwitch({ active }: { active: "day" | "trends" }) {
  return (
    <nav className="view-switch" aria-label="View">
      <Link href="/" className={active === "day" ? "active" : ""} aria-current={active === "day" ? "page" : undefined}>
        Day
      </Link>
      <Link href="/trends" className={active === "trends" ? "active" : ""} aria-current={active === "trends" ? "page" : undefined}>
        Trends
      </Link>
    </nav>
  );
}

function formatValue(metric: TrendMetric, value: number) {
  return value.toLocaleString("en-US", { minimumFractionDigits: metric.decimals, maximumFractionDigits: metric.decimals });
}

function BigNumber({ metric, value }: { metric: TrendMetric; value: number | null }) {
  return (
    <strong className="trend-number">
      {value == null ? "–" : formatValue(metric, value)}
      {value != null && metric.unit ? <small className={metric.unit.length > 3 ? "words" : ""}>{metric.unit}</small> : null}
    </strong>
  );
}

function changeText(metric: TrendMetric, change: number | null) {
  return !change ? "" : `${change > 0 ? "▲" : "▼"} ${formatValue(metric, Math.abs(change))}`;
}

type XY = { x: number; y: number };

// A smooth line through the points, never past the two it joins.
function smoothPath(points: XY[]) {
  return points.slice(1).reduce((path, point, index) => {
    const from = points[index];
    const before = points[index - 1] ?? from;
    const after = points[index + 2] ?? point;
    const within = (y: number) => Math.min(Math.max(from.y, point.y), Math.max(Math.min(from.y, point.y), y));
    const c1 = `${(from.x + (point.x - before.x) / 6).toFixed(1)} ${within(from.y + (point.y - before.y) / 6).toFixed(1)}`;
    const c2 = `${(point.x - (after.x - from.x) / 6).toFixed(1)} ${within(point.y - (after.y - from.y) / 6).toFixed(1)}`;
    return `${path} C${c1} ${c2} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
  }, `M${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`);
}

const WIDTH = 400;

// The line and its fill, stretched to the full width of what holds it. Gaps
// break the line, unless the metric joins them. `fill` takes the height given
// by its parent; `height` is then only the drawing's own scale.
function AreaChart({ metric, points, goals, height, top, bottom, picked, fill }: { metric: TrendMetric; points: TrendPoint[]; goals?: TrendPoint[] | null; height: number; top: number; bottom: number; picked?: number | null; fill?: boolean }) {
  const id = useId();
  const values = points.flatMap((point) => (point.value == null ? [] : [point.value]));
  if (!values.length) return <div className="trend-chart" style={fill ? undefined : { height }} />;
  const goalValues = (goals ?? []).flatMap((point) => (point.value == null ? [] : [point.value]));
  const low = Math.min(...values, ...goalValues);
  const high = Math.max(...values, ...goalValues);
  const pad = Math.max(0, metric.minSpan - (high - low)) / 2;
  const [min, max] = [low - pad, high + pad];
  const y = (value: number) => top + (height - top - bottom) * (1 - (value - min) / (max - min));
  const x = (index: number) => (index / (points.length - 1)) * WIDTH;
  const linesOf = (series: TrendPoint[]) => {
    const runs: XY[][] = [[]];
    series.forEach((point, index) => {
      if (point.value != null) runs.at(-1)!.push({ x: x(index), y: y(point.value) });
      else if (!metric.joinGaps && runs.at(-1)!.length) runs.push([]);
    });
    // A week alone between gaps is a short dash, so it still shows.
    return runs.filter((run) => run.length).map((run) => (run.length === 1 ? [{ x: run[0].x - 4, y: run[0].y }, { x: run[0].x + 4, y: run[0].y }] : run));
  };
  const lines = linesOf(points);
  const mark = picked != null && points[picked].value != null ? { left: `${(x(picked) / WIDTH) * 100}%`, top: `${(y(points[picked].value!) / height) * 100}%` } : null;
  return (
    <div className="trend-chart" style={fill ? undefined : { height }} aria-hidden="true">
      <svg viewBox={`0 0 ${WIDTH} ${height}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity="0.36" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        {lines.map((line, index) => (
          <g key={index}>
            <path d={`${smoothPath(line)} L${line.at(-1)!.x} ${height} L${line[0].x} ${height} Z`} fill={`url(#${id})`} />
            <path className="trend-line" d={smoothPath(line)} />
          </g>
        ))}
        {goals ? linesOf(goals).map((line, index) => <path key={index} className="trend-goal-line" d={smoothPath(line)} />) : null}
      </svg>
      {mark ? (
        <>
          <span className="trend-cursor" style={{ left: mark.left }} />
          <span className="trend-dot" style={mark} />
        </>
      ) : null}
    </div>
  );
}

function RangePicker({ range, onChange }: { range: TrendRange; onChange: (range: TrendRange) => void }) {
  return (
    <div className="trend-ranges" role="group" aria-label="Range">
      {TREND_RANGES.map(({ key }) => (
        <button key={key} type="button" className={range === key ? "active" : ""} aria-pressed={range === key} onClick={() => onChange(key)}>
          {key}
        </button>
      ))}
    </div>
  );
}

function TrendTile({ item, range, size, onOpen }: { item: MetricTrends; range: TrendRange; size: "large" | "small"; onOpen: () => void }) {
  const { metric } = item;
  const trend = item.ranges[range];
  return (
    <button type="button" className={`trend-tile ${size} trend-${metric.key}`} onClick={onOpen}>
      <span className="trend-tile-top">
        <span>{metric.label}</span>
        <span>{changeText(metric, trend.change)}</span>
      </span>
      <BigNumber metric={metric} value={trend.latest} />
      <AreaChart metric={metric} points={trend.points} height={size === "large" ? 96 : 66} top={6} bottom={14} />
    </button>
  );
}

function BackArrow() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

// A few dates under an opened chart, always there: its start, middle and end.
function ChartDates({ dates }: { dates: string[] }) {
  const middle = Math.floor((dates.length - 1) / 2);
  return (
    <div className="trend-dates">
      <span>{shortDate(dates[0])}</span>
      <span>{shortDate(dates[middle])}</span>
      <span>{shortDate(dates.at(-1)!)}</span>
    </div>
  );
}

// Picks a point by touch: press or drag to choose, and it stays chosen after
// the finger lifts. Tapping the chosen one again goes back to the latest.
function usePick(count: number, indexAt: (share: number) => number) {
  const [picked, setPicked] = useState<number | null>(null);
  const pressed = useRef<{ index: number; again: boolean } | null>(null);
  const at = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.min(count - 1, Math.max(0, indexAt((event.clientX - box.left) / box.width)));
  };
  return {
    picked,
    clear: () => setPicked(null),
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        const index = at(event);
        pressed.current = { index, again: index === picked };
        event.currentTarget.setPointerCapture(event.pointerId);
        setPicked(index);
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        if (!pressed.current) return;
        const index = at(event);
        if (index !== pressed.current.index) pressed.current = { index, again: false };
        setPicked(index);
      },
      onPointerUp: () => {
        if (pressed.current?.again) setPicked(null);
        pressed.current = null;
      },
      onPointerCancel: () => {
        pressed.current = null;
      }
    }
  };
}

// One metric opened: its color fills the top, down to the tab bar.
function TrendDetail({ item, range, onRange, onClose }: { item: MetricTrends; range: TrendRange; onRange: (range: TrendRange) => void; onClose: () => void }) {
  const { metric } = item;
  const trend = item.ranges[range];
  const { picked, clear, handlers } = usePick(trend.points.length, (share) => Math.round(share * (trend.points.length - 1)));
  const point = picked == null ? null : trend.points[picked];
  const goal = trend.goals?.at(picked ?? -1)?.value ?? null;
  return (
    <section className={`trend-hero trend-${metric.key}`} aria-label={metric.label}>
      <button type="button" className="trend-back" onClick={onClose}>
        <BackArrow />
        Trends
      </button>
      <h2>{metric.label}</h2>
      <div className="trend-hero-value">
        <BigNumber metric={metric} value={point ? point.value : trend.latest} />
        <span>
          {goal != null ? <span className="trend-hero-goal">{`Goal ${formatValue(metric, goal)}${metric.unit}`}</span> : null}
          {point ? shortDate(point.date) : changeText(metric, trend.change)}
        </span>
      </div>
      <div className="trend-scrub" {...handlers}>
        <AreaChart metric={metric} points={trend.points} goals={trend.goals} height={210} top={20} bottom={20} picked={picked} fill />
      </div>
      <ChartDates dates={trend.points.map((item) => item.date)} />
      <RangePicker
        range={range}
        onChange={(next) => {
          clear();
          onRange(next);
        }}
      />
    </section>
  );
}

// A zone's weeks as bars; the ones that met the goal are full strength.
function ZoneBars({ zone, count, picked, showGoal }: { zone: ZoneWeeks; count: number; picked?: number | null; showGoal?: boolean }) {
  const weeks = zone.weeks.slice(-count);
  const top = Math.max(1, ...weeks.map((week) => week.minutes ?? 0), showGoal ? zone.goal ?? 0 : 0);
  return (
    <span className={`zone-bars zone-${zone.key}${count > 13 ? " tight" : ""}`} aria-hidden="true">
      {weeks.map((week, index) => (
        <span key={week.monday} className={`${zone.goal && (week.minutes ?? 0) < zone.goal ? "short" : ""}${picked === index ? " picked" : ""}`}>
          {week.minutes == null ? null : <span style={{ height: `${(week.minutes / top) * 100}%` }} />}
        </span>
      ))}
      {showGoal && zone.goal ? <span className="zone-bars-goal" style={{ bottom: `${(zone.goal / top) * 100}%` }} /> : null}
    </span>
  );
}

const weeksIn = (range: TrendRange) => TREND_RANGES.find(({ key }) => key === range)!.weeks;

// This week's minutes in each zone, over a bar for each week.
function ZonesTile({ zones, range, onOpen }: { zones: ZoneWeeks[]; range: TrendRange; onOpen: () => void }) {
  return (
    <button type="button" className="trend-tile trend-zones" onClick={onOpen}>
      <span className="trend-tile-top">
        <span>Zone minutes</span>
        <span>This week</span>
      </span>
      <span className="trend-zone-columns">
        {zones.map((zone) => (
          <span key={zone.key} className={`zone-${zone.key}`}>
            <span>{zone.label}</span>
            <strong className="trend-number">{zone.weeks.at(-1)!.minutes ?? "–"}</strong>
            <ZoneBars zone={zone} count={weeksIn(range)} />
          </span>
        ))}
      </span>
    </button>
  );
}

// Zones opened: one zone's weeks at a time, against its weekly goal.
function ZonesDetail({ zones, range, onRange, onClose }: { zones: ZoneWeeks[]; range: TrendRange; onRange: (range: TrendRange) => void; onClose: () => void }) {
  const [key, setKey] = useState<ZoneWeeks["key"]>("moderate");
  const zone = zones.find((item) => item.key === key)!;
  const count = weeksIn(range);
  const weeks = zone.weeks.slice(-count);
  const { picked, clear, handlers } = usePick(count, (share) => Math.floor(share * count));
  const week = weeks[picked ?? count - 1];
  return (
    <section className={`trend-hero trend-zones zone-${zone.key}`} aria-label="Zone minutes">
      <button type="button" className="trend-back" onClick={onClose}>
        <BackArrow />
        Trends
      </button>
      <div className="trend-zone-pick" role="group" aria-label="Zone">
        {zones.map((item) => (
          <button key={item.key} type="button" className={`zone-${item.key}${item.key === key ? " active" : ""}`} aria-pressed={item.key === key} onClick={() => setKey(item.key)}>
            {item.label}
          </button>
        ))}
      </div>
      <div className="trend-hero-value">
        <strong className="trend-number">
          {week.minutes ?? "–"}
          <small>{zone.goal ? ` / ${zone.goal}` : " min"}</small>
        </strong>
        <span>
          {picked == null || picked === count - 1 ? "This week" : <span className="trend-hero-goal">Week of</span>}
          {picked == null || picked === count - 1 ? null : shortDate(week.monday)}
        </span>
      </div>
      <div className="trend-scrub zone-scrub" {...handlers}>
        <ZoneBars zone={zone} count={count} picked={picked} showGoal />
      </div>
      <ChartDates dates={weeks.map((item) => item.monday)} />
      <RangePicker
        range={range}
        onChange={(next) => {
          clear();
          onRange(next);
        }}
      />
    </section>
  );
}

// Trends: a color tile per metric. The open one is in the address (#protein),
// so the phone's back gesture closes it. The screen and its scroll change in
// the same frame: scrolling first showed the tiles jump before one opened.
export function TrendsView({ metrics, zones }: { metrics: MetricTrends[]; zones: ZoneWeeks[] }) {
  const [range, setRange] = useState<TrendRange>("3M");
  const [open, setOpen] = useState<string | null>(null);
  const tilesScroll = useRef(0);
  // Opened from the tiles here, so Back has somewhere to go.
  const pushed = useRef(false);

  useEffect(() => {
    const read = () => setOpen(window.location.hash.slice(1) || null);
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  useLayoutEffect(() => {
    window.scrollTo(0, open ? 0 : tilesScroll.current);
  }, [open]);

  const show = (key: string) => {
    tilesScroll.current = window.scrollY;
    window.history.pushState(null, "", `#${key}`);
    pushed.current = true;
    setOpen(key);
  };
  const close = () => {
    setOpen(null);
    if (pushed.current) window.history.back();
    else window.history.replaceState(null, "", window.location.pathname);
    pushed.current = false;
  };

  const item = metrics.find(({ metric }) => metric.key === open);
  if (item || open === "zones") {
    return (
      <div className="trend-detail">
        {item ? <TrendDetail key={item.metric.key} item={item} range={range} onRange={setRange} onClose={close} /> : <ZonesDetail zones={zones} range={range} onRange={setRange} onClose={close} />}
      </div>
    );
  }
  return (
    <div className="trends">
      <div className="trend-tiles">
        {metrics.map((entry) => (
          <TrendTile key={entry.metric.key} item={entry} range={range} size={entry.metric.key === "protein" ? "large" : "small"} onOpen={() => show(entry.metric.key)} />
        ))}
        <ZonesTile zones={zones} range={range} onOpen={() => show("zones")} />
      </div>
      <div className="trend-ranges-float">
        <RangePicker range={range} onChange={setRange} />
      </div>
    </div>
  );
}
