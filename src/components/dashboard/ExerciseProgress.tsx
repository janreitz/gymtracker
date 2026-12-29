import * as React from 'react';
import { Exercise, Uuid, WorkoutSession } from '../../types';
import { age, formatClock, formatNumber } from '../../format';
import { getSeries, Series } from '../../analysis/metrics';
import { Down } from '../../workout/icons';
import { getMostRecentPr } from './metrics';

// Plotly is most of the app's download, and only these charts need it.
const ExerciseAnalysis = React.lazy(() => import('../../analysis/ExerciseAnalysis').then((m) => ({ default: m.ExerciseAnalysis })));

const ABOUT: Record<Series['metric'], string> = {
  e1rm: 'Estimated one-rep max',
  reps: 'Most reps in a set',
  time: 'Longest set',
  distance: 'Longest distance',
};

const show: Record<Series['metric'], (n: number) => string> = {
  e1rm: (n) => `${Math.round(n)} kg`,
  reps: (n) => `${n} reps`,
  time: formatClock,
  distance: (n) => `${formatNumber(n / 1000)} km`,
};

const STEPS: Record<Series['metric'], number[]> = {
  e1rm: [1, 2, 5, 10, 20, 50, 100],
  reps: [1, 2, 5, 10, 20, 50],
  time: [5, 15, 30, 60, 300, 600, 900, 1800, 3600],
  distance: [100, 500, 1000, 2000, 5000, 10000],
};

// Where the weights end and the reps begin, in % of the chart's height.
const KG_UNTIL = 66;
const REPS_FROM = 76;

const day = (d: Date, year: boolean) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: year ? 'numeric' : undefined });

function LineChart({ series, at, onAt }: { series: Series; at: number; onAt: (i: number | null) => void }) {
  const { points, metric } = series;
  const sets = points.flatMap((p) => p.set ?? []);
  const low = Math.min(...points.map((p) => p.value), ...sets.map((s) => s.weight));
  const high = Math.max(...points.map((p) => p.value));
  const range = high - low;
  // All the same: one line, through the middle.
  const flat = range === 0;
  // With two lines to fit in, the scale ends where they do.
  const tight = sets.length > 0 && !flat;
  const step = flat ? high : (STEPS[metric].find((s) => range / s <= (tight ? 4.5 : 3)) ?? range);
  const bottom = flat ? 0 : tight ? low : Math.max(0, Math.floor(low / step) * step);
  const top = flat ? high * 2 : tight ? high : Math.ceil(high / step) * step;
  const from = points[0].date.getTime();
  const span = points[points.length - 1].date.getTime() - from || 1;
  const x = (i: number) => ((points[i].date.getTime() - from) / span) * 100;
  const height = sets.length > 0 ? KG_UNTIL : 100;
  const y = (v: number) => (1 - (v - bottom) / (top - bottom)) * height;

  // Reps have their own scale in a strip below. On top of the other two they
  // cross them all the time, and none can be followed.
  const fewest = Math.min(...sets.map((s) => s.reps));
  const most = Math.max(...sets.map((s) => s.reps));
  const repStep = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20].find((s) => Math.ceil(most / s) - Math.floor(fewest / s) <= 2) ?? 50;
  const repBottom = Math.floor(fewest / repStep) * repStep;
  const repTop = Math.max(Math.ceil(most / repStep) * repStep, repBottom + repStep);
  const yReps = (reps: number) => REPS_FROM + (1 - (reps - repBottom) / (repTop - repBottom)) * (100 - REPS_FROM);
  const repLines: number[] = [];
  if (sets.length > 0) for (let r = repBottom + repStep; r <= repTop; r += repStep) repLines.push(r);

  const path = (value: (p: Series['points'][number]) => number) =>
    points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)} ${value(p).toFixed(2)}`).join(' ');
  const point = points[at];
  const lines: number[] = [];
  for (let v = (Math.floor(bottom / step) + 1) * step; v <= (flat ? high : top + step / 100); v += step) lines.push(v);

  const plot = React.useRef<HTMLDivElement>(null);
  const look = (e: React.PointerEvent) => {
    const box = plot.current!.getBoundingClientRect();
    const want = ((e.clientX - box.left) / box.width) * 100;
    onAt(points.reduce((best, _, i) => (Math.abs(x(i) - want) < Math.abs(x(best) - want) ? i : best), 0));
  };

  return (
    <div
      className={`chart${sets.length > 0 ? ' has-reps' : ''}`}
      onPointerDown={look}
      onPointerMove={look}
      onPointerLeave={() => onAt(null)}
      onPointerCancel={() => onAt(null)}
    >
      {lines.map((v) => (
        <div key={v} className="chart-line" style={{ top: `${y(v)}%` }}>
          <span>{metric === 'time' ? formatClock(v) : metric === 'distance' ? formatNumber(v / 1000) : v}</span>
        </div>
      ))}
      {repLines.map((r) => (
        <div key={r} className="chart-line is-reps" style={{ top: `${yReps(r)}%` }}>
          <span>{r}</span>
        </div>
      ))}
      <div className="chart-plot" ref={plot}>
        <svg role="img" aria-label={`${ABOUT[metric]} over time`} viewBox="0 0 100 100" preserveAspectRatio="none">
          {sets.length > 0 && (
            <>
              <path className="is-weight" d={path((p) => y(p.set!.weight))} vectorEffect="non-scaling-stroke" />
              <path className="is-reps" d={path((p) => yReps(p.set!.reps))} vectorEffect="non-scaling-stroke" />
            </>
          )}
          <path d={path((p) => y(p.value))} vectorEffect="non-scaling-stroke" />
        </svg>
        {at !== points.length - 1 && <span className="chart-hair" style={{ left: `${x(at)}%` }} />}
        {point.set && (
          <>
            <span className="chart-dot is-weight" style={{ left: `${x(at)}%`, top: `${y(point.set.weight)}%` }} />
            <span className="chart-dot is-reps" style={{ left: `${x(at)}%`, top: `${yReps(point.set.reps)}%` }} />
          </>
        )}
        <span className="chart-dot" style={{ left: `${x(at)}%`, top: `${y(point.value)}%` }} />
      </div>
    </div>
  );
}

// How one exercise has been going. Opens on the one with the latest record.
export function ExerciseProgress({ sessions, exercises }: { sessions: WorkoutSession[]; exercises: Exercise[] }) {
  const all = React.useMemo(
    () =>
      exercises
        .map((exercise) => ({ exercise, series: getSeries(sessions, exercise.id) }))
        .filter((x): x is { exercise: Exercise; series: Series } => x.series !== null)
        .sort((a, b) => a.exercise.name.localeCompare(b.exercise.name)),
    [sessions, exercises]
  );
  const record = React.useMemo(() => getMostRecentPr(sessions, exercises)?.exerciseId, [sessions, exercises]);
  const [picked, setPicked] = React.useState<Uuid | null>(null);
  const [scrubbed, setScrubbed] = React.useState<number | null>(null);
  const [more, setMore] = React.useState(false);

  const shown = all.find((x) => x.exercise.id === (picked ?? record)) ?? all[0];
  if (!shown) return null;

  const { exercise, series } = shown;
  const { points, metric } = series;
  const at = Math.min(scrubbed ?? points.length - 1, points.length - 1);
  const point = points[at];
  const best = Math.max(...points.map((p) => p.value));
  const isBest = points.length > 1 && points.findIndex((p) => p.value === best) === at;
  const thisYear = (d: Date) => d.getFullYear() === new Date().getFullYear();

  return (
    <section>
      <div className="picker">
        <h2>{exercise.name}</h2>
        <Down />
        <select
          aria-label="Exercise"
          value={exercise.id}
          onChange={(e) => {
            setPicked(e.target.value);
            setScrubbed(null);
          }}
        >
          {all.map((x) => (
            <option key={x.exercise.id} value={x.exercise.id}>
              {x.exercise.name}
            </option>
          ))}
        </select>
      </div>
      <div className="chart-now">
        <strong>{show[metric](point.value)}</strong>
        <span className="aside">{scrubbed === null ? `${age(point.date.toISOString())} ago` : day(point.date, !thisYear(point.date))}</span>
        {isBest && <span className="best">best yet</span>}
      </div>
      {point.set && (
        <div className="chart-key">
          <span className="is-weight">Weight {formatNumber(point.set.weight)} kg</span>
          <span className="is-reps">Reps {point.set.reps}</span>
        </div>
      )}
      {points.length > 1 && <LineChart series={series} at={at} onAt={setScrubbed} />}
      <p className="hint">
        {ABOUT[metric]}
        {points.length > 1 && ` since ${points[0].date.toLocaleDateString('en-GB', { month: 'long', year: thisYear(points[0].date) ? undefined : 'numeric' })}`}
      </p>
      {metric === 'e1rm' && (
        <button type="button" className="text-button more-toggle" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? 'Hide charts' : 'More charts'}
          <Down />
        </button>
      )}
      {metric === 'e1rm' && more && (
        <React.Suspense fallback={<div className="more-charts" />}>
          <ExerciseAnalysis sessions={sessions} exercise_id={exercise.id} />
        </React.Suspense>
      )}
    </section>
  );
}
