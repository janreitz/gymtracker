import { ExerciseSet } from '../../types';
import { formatPlannedSet } from '../../format';

export function PlannedSet({ set, index }: { set: ExerciseSet; index: number }) {
  return (
    <div className="set-summary set-summary--planned">
      <span className="set-summary-text set-summary-text--planned">
        Set {index + 1}: {formatPlannedSet(set)}
      </span>
      {set.notes?.trim() && <div className="set-notes-preview">{set.notes}</div>}
    </div>
  );
}
