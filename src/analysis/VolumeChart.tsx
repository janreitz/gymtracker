import Plot from 'react-plotly.js';
import { ExerciseDataPoint } from './metrics';

export function VolumeChart({ exerciseData, exerciseName }: { exerciseData: ExerciseDataPoint[]; exerciseName: string }) {
  if (exerciseData.length === 0) {
    return <div className="empty-chart">No data for this exercise</div>;
  }

  const volumes = exerciseData.map((d) => ({
    date: d.date,
    volume: d.allSets.reduce((sum, set) => sum + (set.weight_kg || 0) * (set.reps || 0), 0),
  }));

  const data = [
    {
      x: volumes.map((d) => d.date),
      y: volumes.map((d) => d.volume),
      type: 'bar',
      marker: { color: '#8b5cf6', line: { color: '#7c3aed', width: 1 } },
      hovertemplate: '<b>%{x|%b %d}</b><br>Volume: %{y:.0f}kg<extra></extra>',
    },
  ];

  const layout = {
    title: { text: `${exerciseName} - Session Volume`, font: { family: 'system-ui', size: 16, color: '#1f2937' } },
    xaxis: { title: 'Date', gridcolor: '#e5e7eb', linecolor: '#d1d5db' },
    yaxis: { title: 'Total Volume (kg)', gridcolor: '#e5e7eb', linecolor: '#d1d5db' },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    margin: { t: 50, r: 20, b: 50, l: 60 },
    bargap: 0.3,
  };

  const config = { responsive: true, displayModeBar: false };

  return <Plot data={data} layout={layout} config={config} style={{ width: '100%', height: '350px' }} />;
}
