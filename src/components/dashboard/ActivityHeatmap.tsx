import { WorkoutSession } from '../../types';
import { countBy } from '../../util';

const DAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface Cell {
  date: string;
  level: 0 | 1 | 2 | 3 | 4;
}

// Weeks run Sun-Sat top to bottom, oldest week leftmost - same orientation
// as the day-of-week and month markers rendered alongside it.
function buildWeeks(sessions: WorkoutSession[], days: number): Cell[][] {
  const counts = countBy(sessions, (s) => new Date(s.started_at).toISOString().split('T')[0]);

  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  start.setUTCDate(start.getUTCDate() - start.getUTCDay()); // back up to the start of that week

  const weeks: Cell[][] = [];
  let currentWeek: Cell[] = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const key = cursor.toISOString().split('T')[0];
    const count = counts[key] ?? 0;
    const level = count === 0 ? 0 : count === 1 ? 3 : 4;
    currentWeek.push({ date: key, level });
    if (cursor.getUTCDay() === 6) {
      weeks.push(currentWeek);
      currentWeek = [];
    }
  }
  if (currentWeek.length > 0) weeks.push(currentWeek);
  return weeks;
}

// Compact GitHub-style contribution grid - hand-rolled rather than a
// charting library, since this is just colored divs on a window of days.
// Used to be dashboard-only, fixed at 8 weeks, with Analysis keeping a
// separate Plotly version of the same idea; now the one calendar view for
// the merged Home page, with `days` driven by a range selector there
// (see HomeView.tsx) instead of a hardcoded constant.
export function ActivityHeatmap({ sessions, days }: { sessions: WorkoutSession[]; days: number }) {
  const weeks = buildWeeks(sessions, days);

  let lastMonth = -1;
  const monthLabels = weeks.map((week) => {
    const month = new Date(week[0].date).getUTCMonth();
    const isNewMonth = month !== lastMonth;
    lastMonth = month;
    return isNewMonth ? MONTH_LABELS[month] : null;
  });

  return (
    <div className="heatmap-wrap">
      <div className="heatmap-daylabels">
        {DAY_LABELS.map((label, i) => (
          <span key={i}>{label}</span>
        ))}
      </div>
      <div className="heatmap-scroll">
        <div className="heatmap-monthlabels">
          {monthLabels.map((label, i) => (
            <span key={i}>{label}</span>
          ))}
        </div>
        <div className="heatmap-columns">
          {weeks.map((week, i) => (
            <div className="heatmap-week" key={i}>
              {week.map((cell) => (
                <div key={cell.date} className="heatmap-cell" data-level={cell.level} title={cell.date} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
