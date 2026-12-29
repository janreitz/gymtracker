import * as React from 'react';
import { formatNumber } from '../format';
import { ExerciseDataPoint } from './metrics';

const PAGE = 10;

export function ExerciseHistory({ exerciseData }: { exerciseData: ExerciseDataPoint[] }) {
  const [shown, setShown] = React.useState(PAGE);
  const latest = [...exerciseData].reverse();

  return (
    <>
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
          {latest.slice(0, shown).map((d) => (
            <tr key={d.date.getTime()}>
              <td>
                {d.date.toLocaleDateString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  year: '2-digit',
                })}
              </td>
              <td>
                {formatNumber(d.weight)} kg × {d.reps}
              </td>
              <td>{Math.round(d.e1rm)} kg</td>
              <td>{d.allSets.length}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {shown < latest.length && (
        <button type="button" className="text-button" onClick={() => setShown(shown + 3 * PAGE)}>
          Show more
        </button>
      )}
    </>
  );
}
