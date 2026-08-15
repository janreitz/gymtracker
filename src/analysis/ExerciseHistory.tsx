import { ExerciseDataPoint } from './metrics';

export function ExerciseHistory({ exerciseData }: { exerciseData: ExerciseDataPoint[] }) {
  if (exerciseData.length === 0) {
    return <div className="empty-chart">No data for this exercise</div>;
  }

  return (
    <div className="exercise-history">
      <h4>Session History</h4>
      <div className="history-table">
        <div className="history-header">
          <span>Date</span>
          <span>Best Set</span>
          <span>e1RM</span>
          <span>Sets</span>
        </div>
        {[...exerciseData].reverse().map((d, i) => (
          <div key={i} className="history-row">
            <span>{d.date.toLocaleDateString()}</span>
            <span>
              {d.weight}kg × {d.reps}
            </span>
            <span>{d.e1rm.toFixed(1)}kg</span>
            <span>{d.allSets.length}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
