import { formatNumber } from '../format';
import { ExerciseDataPoint } from './metrics';

export function ExerciseHistory({ exerciseData }: { exerciseData: ExerciseDataPoint[] }) {
  return (
    <table className="history">
      <thead>
        <tr>
          <th>Date</th>
          <th>Best set</th>
          <th>Est. max</th>
          <th>Sets</th>
        </tr>
      </thead>
      <tbody>
        {[...exerciseData].reverse().map((d) => (
          <tr key={d.date.getTime()}>
            <td>{d.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' })}</td>
            <td>
              {formatNumber(d.weight)} kg × {d.reps}
            </td>
            <td>{Math.round(d.e1rm)} kg</td>
            <td>{d.allSets.length}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
