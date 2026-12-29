import Plot from 'react-plotly.js';
import { ExerciseDataPoint } from './metrics';
import { PLOT } from './plot';

export function VolumeChart({ exerciseData }: { exerciseData: ExerciseDataPoint[] }) {
  const data = [
    {
      x: exerciseData.map((d) => d.date),
      y: exerciseData.map((d) => d.allSets.reduce((sum, set) => sum + (set.weight_kg || 0) * (set.reps || 0), 0)),
      type: 'bar',
      marker: { color: PLOT.ink },
      hovertemplate: '%{x|%-d %b %Y}<br>%{y:.0f} kg<extra></extra>',
    },
  ];
  return <Plot data={data} layout={PLOT.layout({}, { title: { text: 'Weight × reps, kg' } })} config={PLOT.config} style={PLOT.style} />;
}
