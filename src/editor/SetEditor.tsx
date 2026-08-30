import * as React from 'react';
import { CollaboratorResource, ExerciseSet, SessionKind, WorkoutSession } from '../types';
import { useAuth } from '../auth/AuthContext';
import { useDeleteSet, useUpdateSet } from '../api/hooks';
import { useEditorMode } from './EditorModeContext';
import { InputGroup } from './InputGroup';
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
  sessionKind,
  onDone,
}: {
  parent: CollaboratorResource;
  session: WorkoutSession | null;
  set: ExerciseSet;
  sessionKind: SessionKind;
  onDone?: () => void;
}) {
  const editorMode = useEditorMode();
  const { user } = useAuth();
  const updateSet = useUpdateSet(parent);
  const deleteSet = useDeleteSet(parent);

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

  const isCardio = sessionKind === 'cardio';

  const handleSave = () => {
    const weight_kg = !isCardio && weight ? convertWeightToKg(weight, weightUnit) : undefined;
    const duration_seconds = duration ? convertDurationToSeconds(duration, durationUnit) : undefined;
    const distance_meters = isCardio && distance ? convertDistanceToMeters(distance, distanceUnit) : undefined;

    if (!weight_kg && !reps && !duration_seconds && !distance_meters) {
      alert(isCardio ? 'Enter at least duration or distance!' : 'Enter at least weight, reps, or duration!');
      return;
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
        reps: !isCardio && reps ? reps : undefined,
        duration_seconds,
        duration_display_unit: duration_seconds ? durationUnit : undefined,
        distance_meters,
        distance_display_unit: distance_meters ? distanceUnit : undefined,
        notes: notes || undefined,
      },
    });

    onDone?.();
  };

  const performers = session ? [{ id: session.owner_id, name: 'Owner' }, ...session.collaborators.map((c) => ({ id: c.user_id, name: c.display_name }))] : [];

  return (
    <div className="set-edit">
      <div className="set-input-row">
        {isCardio ? (
          <>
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
          </>
        ) : (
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
          </>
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
