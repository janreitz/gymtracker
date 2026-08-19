import Plot from 'react-plotly.js';
import { WorkoutSession } from '../types';
import { countBy } from '../util';

export function CalendarHeatmap({ sessions }: { sessions: WorkoutSession[] }) {
  if (sessions.length === 0) {
    return <div className="empty-chart">No sessions recorded</div>;
  }

  const sessionCountByDate = countBy(sessions, (session) => new Date(session.started_at).toISOString().split('T')[0]);
  const dates = Object.keys(sessionCountByDate).sort();

  if (dates.length === 0) {
    return <div className="empty-chart">No sessions recorded</div>;
  }

  const startDate = new Date(dates[0]);
  const endDate = new Date();
  const allDates = [];
  const currentDate = new Date(startDate);

  while (currentDate <= endDate) {
    allDates.push(currentDate.toISOString().split('T')[0]);
    currentDate.setUTCDate(currentDate.getUTCDate() + 1);
  }

  const weeks: number[] = [];
  const weekdays: number[] = [];
  const values: number[] = [];
  const hoverTexts: string[] = [];

  allDates.forEach((date, i) => {
    const d = new Date(date);
    const week = Math.floor(i / 7);
    const day = d.getDay();

    weeks.push(week);
    weekdays.push(day);
    values.push(sessionCountByDate[date] || 0);
    hoverTexts.push(`${date}: ${sessionCountByDate[date] || 0} session(s)`);
  });

  const data = [
    {
      x: weeks,
      y: weekdays,
      z: values,
      type: 'heatmap',
      colorscale: [
        [0, '#ebedf0'],
        [0.25, '#9be9a8'],
        [0.5, '#40c463'],
        [0.75, '#30a14e'],
        [1, '#216e39'],
      ],
      showscale: false,
      text: hoverTexts,
      hovertemplate: '%{text}<extra></extra>',
      xgap: 2,
      ygap: 2,
    },
  ];

  const layout = {
    title: { text: 'Workout Activity', font: { family: 'system-ui', size: 16, color: '#1f2937' } },
    yaxis: {
      tickmode: 'array',
      tickvals: [0, 1, 2, 3, 4, 5, 6],
      ticktext: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      autorange: 'reversed',
    },
    xaxis: { showticklabels: false, showgrid: false },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    margin: { t: 50, r: 20, b: 20, l: 40 },
  };

  const config = { responsive: true, displayModeBar: false };

  return <Plot data={data} layout={layout} config={config} style={{ width: '100%', height: '200px' }} />;
}
