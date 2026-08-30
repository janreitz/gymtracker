import * as React from 'react';
import { WorkoutSession } from '../../types';
import { useHeartRateSamples } from '../../api/hooks';
import { formatDuration } from '../../format';

// Replaces the old fixed-window sparkline for the cardio HR panel: that
// version plotted the last N *readings* at equal spacing regardless of when
// they were actually taken, which looked fine right up until a screen lock
// mid-run stopped notifications for several minutes (see useWakeLock.ts) -
// the gap just vanished, redrawn as if the run had continued at an
// unbroken pace. This plots real elapsed time on the x-axis instead, so a
// dead stretch reads as a gap, and adds a range selector so a long run
// isn't stuck reviewing only the last ~40 seconds.

type HrRange = '5m' | '15m' | 'exercise' | 'session';

const RANGE_OPTIONS: { value: HrRange; label: string }[] = [
  { value: '5m', label: '5 Min' },
  { value: '15m', label: '15 Min' },
  { value: 'exercise', label: 'Exercise' },
  { value: 'session', label: 'Session' },
];

// A gap this long breaks the line rather than drawing a connector across
// it - a live-connected HRM notifies roughly once a second, so tens of
// seconds with nothing already means something stopped (screen lock, HRM
// out of range), not just infrequent sampling.
const GAP_MS = 30_000;

const PLOT_WIDTH = 300;
const Y_AXIS_WIDTH = 24;
const CHART_WIDTH = Y_AXIS_WIDTH + PLOT_WIDTH;
const PLOT_HEIGHT = 70;
const AXIS_BAND = 16;
const CHART_HEIGHT = PLOT_HEIGHT + AXIS_BAND;
const NICE_TICK_STEPS_MS = [
  30_000, 60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 15 * 60_000, 30 * 60_000, 60 * 60_000, 2 * 3_600_000, 3 * 3_600_000, 6 * 3_600_000,
];
const NICE_BPM_STEPS = [10, 20, 25, 50, 100];

// The most recently added exercise's earliest logged set - "current
// exercise" for both session kinds alike, not just cardio's usual single
// entry (a strength session switching lifts is exactly where this filter
// earns its keep).
function currentExerciseStartedAt(session: WorkoutSession): string | undefined {
  const last = session.exercises[session.exercises.length - 1];
  if (!last) return undefined;
  const loggedTimes = last.sets.map((s) => s.logged_at).filter((t): t is string => !!t);
  return loggedTimes.length > 0 ? loggedTimes.reduce((min, t) => (t < min ? t : min)) : undefined;
}

function chooseTickStepMs(spanMs: number): number {
  const target = spanMs / 5; // aim for ~5 ticks across the plot
  return NICE_TICK_STEPS_MS.find((step) => step >= target) ?? NICE_TICK_STEPS_MS[NICE_TICK_STEPS_MS.length - 1];
}

function chooseBpmTickStep(maxValue: number): number {
  const target = maxValue / 4; // aim for ~3 ticks over the plot height
  return NICE_BPM_STEPS.find((step) => step >= target) ?? NICE_BPM_STEPS[NICE_BPM_STEPS.length - 1];
}

interface Point {
  t: number;
  bpm: number;
}

// Contiguous runs only - a point after a >GAP_MS silence starts a new
// segment instead of extending the last one, so the polyline never bridges
// dead time with a straight line implying continuous data.
function splitIntoSegments(points: Point[]): Point[][] {
  const segments: Point[][] = [];
  let current: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    if (i > 0 && points[i].t - points[i - 1].t > GAP_MS) {
      if (current.length > 0) segments.push(current);
      current = [];
    }
    current.push(points[i]);
  }
  if (current.length > 0) segments.push(current);
  return segments;
}

export function HrChart({ session }: { session: WorkoutSession }) {
  const [range, setRange] = React.useState<HrRange>('session');
  const isLive = session.completed_at === null;
  const [now, setNow] = React.useState(Date.now());

  // A completed session anchors to when it actually ended, not the current
  // moment - reviewing a session from last week with "5 Min" meaning "5
  // minutes before right now" would just show nothing (all its samples are
  // days away from "now"). Ticking `now` at all is pointless for the same
  // reason once the session is over: nowOrEnd is a fixed timestamp either
  // way.
  React.useEffect(() => {
    if (!isLive) return;
    const interval = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(interval);
  }, [isLive]);

  const { data: samples } = useHeartRateSamples(session.id, isLive);

  const sessionStartMs = new Date(session.started_at).getTime();
  const nowOrEnd = isLive ? now : new Date(session.completed_at as string).getTime();
  const exerciseStartedAt = currentExerciseStartedAt(session);

  const rangeStartMs = React.useMemo(() => {
    switch (range) {
      case '5m':
        return nowOrEnd - 5 * 60_000;
      case '15m':
        return nowOrEnd - 15 * 60_000;
      case 'exercise':
        return new Date(exerciseStartedAt ?? session.started_at).getTime();
      case 'session':
        return sessionStartMs;
    }
  }, [range, nowOrEnd, exerciseStartedAt, session.started_at, sessionStartMs]);

  const points = React.useMemo(() => {
    return (samples ?? [])
      .map((s) => ({ t: new Date(s.recorded_at).getTime(), bpm: s.bpm }))
      .filter((p) => p.t >= rangeStartMs)
      .sort((a, b) => a.t - b.t);
  }, [samples, rangeStartMs]);

  const rangeEndMs = Math.max(nowOrEnd, points[points.length - 1]?.t ?? nowOrEnd, rangeStartMs + 1);
  const spanMs = rangeEndMs - rangeStartMs;

  const xScale = (t: number) => Y_AXIS_WIDTH + ((t - rangeStartMs) / spanMs) * PLOT_WIDTH;
  const maxBpm = points.length > 0 ? Math.max(...points.map((p) => p.bpm)) * 1.1 : 1;
  const yScale = (bpm: number) => PLOT_HEIGHT - (bpm / maxBpm) * PLOT_HEIGHT;

  const segments = splitIntoSegments(points).filter((seg) => seg.length >= 2);

  const tickStepMs = chooseTickStepMs(spanMs);
  const ticks: number[] = [];
  for (let t = Math.ceil(rangeStartMs / tickStepMs) * tickStepMs; t <= rangeEndMs; t += tickStepMs) {
    ticks.push(t);
  }

  // Stops short of maxBpm itself (which already has 10% headroom baked in)
  // so the topmost label doesn't crowd the plot's top edge.
  const bpmTickStep = chooseBpmTickStep(maxBpm);
  const bpmTicks: number[] = [];
  for (let bpm = bpmTickStep; bpm < maxBpm; bpm += bpmTickStep) {
    bpmTicks.push(bpm);
  }

  return (
    <div className="hr-chart">
      <div className="hr-range-row">
        {RANGE_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className={`hr-range-btn${range === opt.value ? ' is-active' : ''}`}
            onClick={() => setRange(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <svg className="hr-chart-svg" viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}>
        {bpmTicks.map((bpm) => {
          const y = yScale(bpm);
          return (
            <g key={bpm}>
              <line x1={Y_AXIS_WIDTH} y1={y} x2={CHART_WIDTH} y2={y} stroke="var(--line)" strokeWidth="1" />
              <text x={Y_AXIS_WIDTH - 4} y={y + 3} textAnchor="end" className="hr-chart-tick-label">
                {bpm}
              </text>
            </g>
          );
        })}

        {ticks.map((t) => {
          const x = xScale(t);
          const elapsedSeconds = Math.max(0, Math.round((t - sessionStartMs) / 1000));
          return (
            <g key={t}>
              <line x1={x} y1="0" x2={x} y2={PLOT_HEIGHT} stroke="var(--line)" strokeWidth="1" />
              <text x={x} y={PLOT_HEIGHT + 11} textAnchor="middle" className="hr-chart-tick-label">
                {formatDuration(elapsedSeconds)}
              </text>
            </g>
          );
        })}

        {segments.map((seg, i) => {
          const linePoints = seg.map((p) => `${xScale(p.t).toFixed(1)},${yScale(p.bpm).toFixed(1)}`).join(' ');
          const areaPoints = `${xScale(seg[0].t).toFixed(1)},${PLOT_HEIGHT} ${linePoints} ${xScale(seg[seg.length - 1].t).toFixed(1)},${PLOT_HEIGHT}`;
          return (
            <React.Fragment key={i}>
              <polygon className="hr-chart-area" points={areaPoints} />
              <polyline className="hr-chart-line" points={linePoints} />
            </React.Fragment>
          );
        })}
      </svg>

      {points.length === 0 && <p className="hr-chart-empty">No heart rate data in this range yet.</p>}
    </div>
  );
}
