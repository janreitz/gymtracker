import Plot from 'react-plotly.js';
import { calculate1RM, ExerciseDataPoint } from './metrics';
import { PLOT } from './plot';

// Pale for the oldest sessions, dark for the latest.
const OLD_TO_NEW: [number, string][] = [
  [0, '#c5d0d7'],
  [1, PLOT.ink],
];

export function ScatterChart({ sets }: { sets: ExerciseDataPoint[] }) {
  if (sets.length === 0) return null;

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
          colorscale: OLD_TO_NEW,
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
      colorscale: OLD_TO_NEW,
      cmin: minDate,
      cmax: maxDate,
      line: { color: '#fff', width: 1 },
    },
    line: { color: 'rgba(150, 150, 150, 0.4)', width: 2 },
    text: sets.map((d) => {
      const key = `${d.reps}-${d.weight}`;
      const data = pointData.get(key)!;
      const e1rm = calculate1RM(d.weight, d.reps);
      return `Estimated max ${Math.round(e1rm)} kg<br>` + `${formatDates(data.times)}`;
    }),
    hovertemplate: '<b>%{y} kg × %{x} reps</b><br>%{text}<extra></extra>',
    showlegend: false,
  };

  const data = [...ringTraces, trace].filter(Boolean);

  return (
    <Plot
      data={data}
      layout={PLOT.layout({ title: { text: 'Reps' }, dtick: sets.some((d) => d.reps > 12) ? 5 : 1 }, { title: { text: 'Weight, kg' } })}
      config={PLOT.config}
      style={PLOT.style}
    />
  );
}
