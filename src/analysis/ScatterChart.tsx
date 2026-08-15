import Plot from 'react-plotly.js';
import { calculate1RM, SetDataPoint } from './metrics';

export function ScatterChart({ sets, exerciseName }: { sets: SetDataPoint[]; exerciseName: string }) {
  if (sets.length === 0) {
    return <div className="empty-chart">No data for this exercise</div>;
  }

  const allTimes = sets.map((s) => s.date.getTime());
  const minDate = Math.min(...allTimes);
  const maxDate = Math.max(...allTimes);

  const pointData = new Map<string, { reps: number; weight: number; times: number[] }>();
  sets.forEach((set) => {
    const key = `${set.reps}-${set.weight}`;
    const existing = pointData.get(key);
    if (existing) {
      existing.times.push(set.date.getTime());
    } else {
      pointData.set(key, { reps: set.reps, weight: set.weight, times: [set.date.getTime()] });
    }
  });

  pointData.forEach((data) => data.times.sort((a, b) => a - b));

  const baseSize = 12;
  const ringGap = 6;

  const maxOccurrences = Math.max(...[...pointData.values()].map((d) => d.times.length));
  const ringTraces = [];

  for (let ringIndex = 0; ringIndex < maxOccurrences - 1; ringIndex++) {
    const pointsWithThisRing = [...pointData.values()]
      .filter((d) => d.times.length > ringIndex + 1)
      .map((d) => ({
        reps: d.reps,
        weight: d.weight,
        time: d.times[ringIndex],
        ringSize: d.times.length - 1 - ringIndex,
      }));

    if (pointsWithThisRing.length > 0) {
      ringTraces.push({
        x: pointsWithThisRing.map((d) => d.reps),
        y: pointsWithThisRing.map((d) => d.weight),
        type: 'scatter' as const,
        mode: 'markers' as const,
        marker: {
          size: pointsWithThisRing.map((d) => baseSize + d.ringSize * ringGap),
          color: pointsWithThisRing.map((d) => d.time),
          colorscale: 'Viridis',
          cmin: minDate,
          cmax: maxDate,
          opacity: 0.8,
          line: { color: 'rgba(255, 255, 255, 0.5)', width: 1 },
        },
        hoverinfo: 'skip' as const,
        showlegend: false,
      });
    }
  }

  const formatDates = (times: number[]) => times.map((t) => new Date(t).toLocaleDateString()).join('<br>');

  const trace = {
    x: sets.map((d) => d.reps),
    y: sets.map((d) => d.weight),
    type: 'scatter' as const,
    mode: 'lines+markers' as const,
    marker: {
      size: baseSize,
      color: allTimes,
      colorscale: 'Viridis',
      cmin: minDate,
      cmax: maxDate,
      line: { color: '#fff', width: 1 },
    },
    line: { color: 'rgba(150, 150, 150, 0.4)', width: 2 },
    text: sets.map((d) => {
      const key = `${d.reps}-${d.weight}`;
      const data = pointData.get(key)!;
      const e1rm = calculate1RM(d.weight, d.reps);
      return `<b>e1RM:</b> ${e1rm.toFixed(1)}kg<br>` + `<b>Sessions:</b><br>${formatDates(data.times)}`;
    }),
    hovertemplate: '<b>%{y} kg × %{x} reps</b><br>%{text}<extra></extra>',
    hoverlabel: { bgcolor: '#f3f4f6', bordercolor: '#6b7280', font: { color: '#6b7280', size: 12 } },
    showlegend: false,
  };

  const data = [...ringTraces, trace].filter(Boolean);

  const layout = {
    title: { text: `${exerciseName} - Weight vs Reps`, font: { family: 'system-ui', size: 16, color: '#1f2937' } },
    xaxis: {
      title: { text: 'Reps', font: { size: 14, color: '#374151' } },
      gridcolor: '#e5e7eb',
      linecolor: '#d1d5db',
      dtick: 1,
    },
    yaxis: {
      title: { text: 'Weight (kg)', font: { size: 14, color: '#374151' } },
      gridcolor: '#e5e7eb',
      linecolor: '#d1d5db',
    },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    margin: { t: 50, r: 20, b: 50, l: 60 },
    hovermode: 'closest',
  };

  const config = { responsive: true, displayModeBar: false };

  return <Plot data={data} layout={layout} config={config} style={{ width: '100%', height: '350px' }} />;
}
