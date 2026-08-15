import Plot from 'react-plotly.js';
import { ExerciseDataPoint } from './metrics';

export function ProgressChart({ exerciseData, exerciseName }: { exerciseData: ExerciseDataPoint[]; exerciseName: string }) {
  if (exerciseData.length === 0) {
    return <div className="empty-chart">No data for this exercise</div>;
  }

  const data = [
    {
      x: exerciseData.map((d) => d.date),
      y: exerciseData.map((d) => d.e1rm),
      type: 'scatter',
      mode: 'lines+markers',
      name: 'Estimated 1RM',
      line: { color: '#10b981', width: 3, shape: 'spline' },
      marker: { size: 10, color: '#10b981', line: { color: '#fff', width: 2 } },
      hovertemplate: '<b>%{x|%b %d}</b><br>e1RM: %{y:.1f}kg<extra></extra>',
    },
  ];

  const layout = {
    title: { text: `${exerciseName} - Estimated 1RM Progress`, font: { family: 'system-ui', size: 16, color: '#1f2937' } },
    xaxis: { title: 'Date', gridcolor: '#e5e7eb', linecolor: '#d1d5db' },
    yaxis: { title: 'Weight (kg)', gridcolor: '#e5e7eb', linecolor: '#d1d5db' },
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    margin: { t: 50, r: 20, b: 50, l: 60 },
    hovermode: 'closest',
  };

  const config = { responsive: true, displayModeBar: false };

  return <Plot data={data} layout={layout} config={config} style={{ width: '100%', height: '350px' }} />;
}
