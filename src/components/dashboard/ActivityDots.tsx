import * as React from 'react';
import { Exercise, WorkoutSession } from '../../types';
import { groupBy } from '../../util';
import { classifyDayActivity, DayActivityKind } from './metrics';

const RANGES = [
  { label: '8w', name: '8 weeks', weeks: 8 },
  { label: '6m', name: '6 months', weeks: 26 },
  { label: '1y', name: '1 year', weeks: 53 },
];

const LEGEND: Record<DayActivityKind, string> = { strength: 'Strength', cardio: 'Cardio', mixed: 'Both' };

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

// One dot per day, a column per week from Monday to Sunday, always as wide
// as the screen.
export function ActivityDots({ sessions, exercises }: { sessions: WorkoutSession[]; exercises: Exercise[] }) {
  const [range, setRange] = React.useState(RANGES[0]);
  const byDay = React.useMemo(() => groupBy(sessions, (s) => dayKey(new Date(s.started_at))), [sessions]);

  const today = new Date();
  const first = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7) - (range.weeks - 1) * 7);
  const days: { date: Date; kind: DayActivityKind | null }[] = [];
  for (const d = new Date(first); d <= today; d.setDate(d.getDate() + 1)) {
    const that = byDay[dayKey(d)];
    days.push({ date: new Date(d), kind: that ? classifyDayActivity(that, exercises) : null });
  }
  const active = days.filter((d) => d.kind).length;
  const kinds = (['strength', 'cardio', 'mixed'] as const).filter((k) => k !== 'mixed' || days.some((d) => d.kind === 'mixed'));

  return (
    <section>
      <div className="section-head">
        <h2>Activity</h2>
        <div className="segmented">
          {RANGES.map((r) => (
            <button key={r.label} type="button" aria-pressed={r === range} aria-label={r.name} onClick={() => setRange(r)}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <div className="dots" data-range={range.label} role="img" aria-label={`Trained on ${active} days in the last ${range.name}`}>
        {days.map(({ date, kind }) => (
          <span
            key={date.getTime()}
            data-kind={kind ?? undefined}
            title={`${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}${kind ? `, ${LEGEND[kind].toLowerCase()}` : ''}`}
          />
        ))}
      </div>
      <div className="dots-legend">
        <span>Since {first.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: first.getFullYear() === today.getFullYear() ? undefined : 'numeric' })}</span>
        {kinds.map((k) => (
          <span key={k} className="dots">
            <span data-kind={k} />
            {LEGEND[k]}
          </span>
        ))}
      </div>
    </section>
  );
}
