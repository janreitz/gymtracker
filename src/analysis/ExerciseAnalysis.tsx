import * as React from 'react';
import { Uuid, WorkoutSession } from '../types';
import { getBestSetsPerSession, getExerciseData } from './metrics';
import { ScatterChart } from './ScatterChart';
import { VolumeChart } from './VolumeChart';
import { ExerciseHistory } from './ExerciseHistory';

const TABS = ['Weight & reps', 'Volume', 'History'] as const;

export function ExerciseAnalysis({ sessions, exercise_id }: { sessions: WorkoutSession[]; exercise_id: Uuid }) {
  const [tab, setTab] = React.useState<(typeof TABS)[number]>(TABS[0]);
  const data = React.useMemo(() => getExerciseData(sessions, exercise_id), [sessions, exercise_id]);
  const best = React.useMemo(() => getBestSetsPerSession(sessions, exercise_id), [sessions, exercise_id]);

  return (
    <div className="more-charts">
      <div className="segmented">
        {TABS.map((t) => (
          <button key={t} type="button" aria-pressed={t === tab} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {tab === 'Weight & reps' && <ScatterChart sets={best} />}
      {tab === 'Volume' && <VolumeChart exerciseData={data} />}
      {tab === 'History' && <ExerciseHistory exerciseData={data} />}
    </div>
  );
}
