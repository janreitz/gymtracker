import * as React from 'react';
import { CollaboratorResource, ExerciseKind, ExerciseSet, Uuid, WorkoutSession } from '../types';
import { useAuth } from '../auth/AuthContext';
import { useDeleteSet, useExercises, useSessions, useUpdateExercise, useUpdateSet } from '../api/hooks';
import { useEditorMode } from './EditorModeContext';
import { InputGroup } from './InputGroup';
import { calculate1RM, getExerciseData } from '../analysis/metrics';
import {
  convertDistanceToMeters,
  convertDurationToSeconds,
  convertKgToDisplayUnit,
  convertMetersToDisplayUnit,
  convertSecondsToDisplayUnit,
  convertWeightToKg,
} from '../format';

export function SetEditor({
  parent,
  session,
  set,
  exercise_id,
  onDone,
}: {
  parent: CollaboratorResource;
  session: WorkoutSession | null;
  set: ExerciseSet;
  exercise_id: Uuid;
  onDone?: (justHitPr?: boolean) => void;
}) {
  const editorMode = useEditorMode();
  const { user } = useAuth();
  const updateSet = useUpdateSet(parent);
  const deleteSet = useDeleteSet(parent);
  const { data: allSessions } = useSessions();
  const { data: exercises } = useExercises();
  const updateExercise = useUpdateExercise();

  // Which fields are relevant for this exercise (see ExerciseKind) - a
  // still-'mixed' one shows everything.
  const exercise = exercises?.find((e) => e.id === exercise_id);
  const showWeightReps = exercise?.kind !== 'cardio';
  const showDistance = exercise?.kind !== 'strength';

  const [weight, setWeight] = React.useState(set.weight_kg ? convertKgToDisplayUnit(set.weight_kg, set.weight_display_unit || 'kg') : 0);
  const [weightUnit, setWeightUnit] = React.useState(set.weight_display_unit || 'kg');
  const [reps, setReps] = React.useState(set.reps || 0);
  const [duration, setDuration] = React.useState(
    set.duration_seconds ? convertSecondsToDisplayUnit(set.duration_seconds, set.duration_display_unit || 'm') : 0
  );
  const [durationUnit, setDurationUnit] = React.useState(set.duration_display_unit || 'm');
  const [distance, setDistance] = React.useState(
    set.distance_meters ? convertMetersToDisplayUnit(set.distance_meters, set.distance_display_unit || 'km') : 0
  );
  const [distanceUnit, setDistanceUnit] = React.useState(set.distance_display_unit || 'km');
  const [notes, setNotes] = React.useState(set.notes || '');
  const [performed_by, setPerformedBy] = React.useState(set.performed_by || user?.id || '');

  const handleSave = () => {
    const weight_kg = weight ? convertWeightToKg(weight, weightUnit) : undefined;
    const duration_seconds = duration ? convertDurationToSeconds(duration, durationUnit) : undefined;
    const distance_meters = distance ? convertDistanceToMeters(distance, distanceUnit) : undefined;

    if (!weight_kg && !reps && !duration_seconds && !distance_meters) {
      const fieldNames = showWeightReps && showDistance
        ? 'weight, reps, time, or distance'
        : showWeightReps
        ? 'weight, reps, or time'
        : 'time or distance';
      alert(`Enter at least ${fieldNames}!`);
      return;
    }

    // First real set for a still-'mixed' exercise - infer which bucket it
    // belongs to so future sets show a focused form (see ExerciseKind).
    // Ambiguous (time only, no weight/reps/distance) is left 'mixed'
    // rather than guessed; wrong guesses are fixed in the exercise
    // library, not re-inferred here.
    if (exercise && exercise.kind === 'mixed') {
      let inferredKind: ExerciseKind | undefined;
      if (weight_kg || reps) inferredKind = 'strength';
      else if (distance_meters) inferredKind = 'cardio';
      if (inferredKind) updateExercise.mutate({ id: exercise.id, patch: { kind: inferredKind } });
    }

    // A new all-time e1RM for this exercise, checked against every other
    // completed session plus any other set already logged this session
    // (so a second PR-beating set later in the same session still counts,
    // but re-confirming the set that already set the record doesn't).
    let justHitPr = false;
    if (session && weight_kg && reps) {
      const candidateE1rm = calculate1RM(weight_kg, reps);
      const loggedExercise = session.exercises.find((le) => le.id === set.logged_exercise_id);
      if (loggedExercise) {
        const priorSessionsBest = Math.max(
          0,
          ...getExerciseData(
            (allSessions ?? []).filter((s) => s.completed_at !== null && s.id !== session.id),
            loggedExercise.exercise_id
          ).map((p) => p.e1rm)
        );
        const sameSessionBest = Math.max(
          0,
          ...loggedExercise.sets
            .filter((s) => s.id !== set.id)
            .map((s) => (s.weight_kg && s.reps ? calculate1RM(s.weight_kg, s.reps) : 0))
        );
        justHitPr = candidateE1rm > Math.max(priorSessionsBest, sameSessionBest);
      }
    }

    updateSet.mutate({
      set_id: set.id,
      logged_exercise_id: set.logged_exercise_id,
      patch: {
        ...(editorMode === 'session'
          ? { performed_by, logged_at: set.logged_at || new Date().toISOString() }
          : {}),
        weight_kg,
        weight_display_unit: weight_kg ? weightUnit : undefined,
        reps: reps || undefined,
        duration_seconds,
        duration_display_unit: duration_seconds ? durationUnit : undefined,
        distance_meters,
        distance_display_unit: distance_meters ? distanceUnit : undefined,
        notes: notes || undefined,
      },
    });

    onDone?.(justHitPr);
  };

  const performers = session ? [{ id: session.owner_id, name: 'Owner' }, ...session.collaborators.map((c) => ({ id: c.user_id, name: c.display_name }))] : [];

  return (
    <div className="set-edit">
      <div className="set-input-row">
        {showWeightReps && (
          <>
            <InputGroup label="Weight">
              <input
                type="number"
                step="0.5"
                className="set-input-field set-input-field--weight"
                value={weight}
                onChange={(e) => setWeight(parseFloat(e.target.value) || 0)}
              />
              <select className="set-input-select" value={weightUnit} onChange={(e) => setWeightUnit(e.target.value)}>
                <option value="kg">kg</option>
                <option value="lb">lb</option>
              </select>
            </InputGroup>

            <InputGroup label="Reps">
              <input
                type="number"
                className="set-input-field set-input-field--reps"
                value={reps}
                onChange={(e) => setReps(parseInt(e.target.value) || 0)}
              />
            </InputGroup>
          </>
        )}

        <InputGroup label="Time">
          <input
            type="number"
            className="set-input-field set-input-field--duration"
            value={duration}
            onChange={(e) => setDuration(parseFloat(e.target.value) || 0)}
          />
          <select className="set-input-select" value={durationUnit} onChange={(e) => setDurationUnit(e.target.value)}>
            <option value="s">s</option>
            <option value="m">m</option>
            <option value="h">h</option>
          </select>
        </InputGroup>

        {showDistance && (
          <InputGroup label="Distance">
            <input
              type="number"
              step="0.01"
              className="set-input-field set-input-field--distance"
              value={distance}
              onChange={(e) => setDistance(parseFloat(e.target.value) || 0)}
            />
            <select className="set-input-select" value={distanceUnit} onChange={(e) => setDistanceUnit(e.target.value)}>
              <option value="m">m</option>
              <option value="km">km</option>
              <option value="mi">mi</option>
            </select>
          </InputGroup>
        )}
      </div>

      <div className="set-input-row">
        <InputGroup label="Note">
          <input
            type="text"
            className="set-input-field set-input-field--notes"
            placeholder="Optional notes..."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </InputGroup>
      </div>

      {editorMode === 'session' && performers.length > 1 && (
        <InputGroup label="By">
          <select className="set-input-select" value={performed_by} onChange={(e) => setPerformedBy(e.target.value)}>
            {performers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </InputGroup>
      )}

      <div className="set-edit-actions">
        <button className="icon-btn icon-btn--ok" title="Save set" onClick={handleSave}>
          ✓
        </button>
        <button className="icon-btn icon-btn--danger" title="Remove set" onClick={() => deleteSet.mutate(set)}>
          ✘
        </button>
      </div>
    </div>
  );
}
