import React from 'react';
import { ExerciseSet } from '../types';

interface SetSummaryProps {
  set: ExerciseSet;
  exerciseIndex: number;
  setIndex: number;
  onEdit: () => void;
  onRemove: () => void;
}

function formatExerciseSet(set: ExerciseSet): string {
  const parts: string[] = [];

  if (set.weight_kg && set.weightDisplayUnit) {
    // You'll need to import/define convertKgToDisplayUnit
    const displayWeight = set.weight_kg; // Simplified for now
    parts.push(`${displayWeight.toFixed(1)}${set.weightDisplayUnit}`);
  }

  if (set.reps) {
    parts.push(`${set.reps} reps`);
  }

  if (set.duration_seconds) {
    const minutes = Math.floor(set.duration_seconds / 60);
    const seconds = set.duration_seconds % 60;
    if (minutes > 0) {
      parts.push(`${minutes}:${seconds.toString().padStart(2, '0')}`);
    } else {
      parts.push(`${set.duration_seconds}s`);
    }
  }


  return parts.join(', ');
}

export function SetSummary({
  set,
  exerciseIndex,
  setIndex,
  onEdit,
  onRemove
}: SetSummaryProps) {
  const summaryText = formatExerciseSet(set) || 'Empty set';

  return (
    <div className="set-summary">
      <span className="set-summary-text">{summaryText}</span>

      {set.notes && set.notes.trim() && (
        <div className="set-notes-preview">{set.notes}</div>
      )}

      <div className="compact-button-row">
        <button className="compact-btn btn-colors-subtle" title="Edit set" onClick={(e) => {
          e.preventDefault();
          onEdit();
        }}>✏️</button>
        <button className="compact-btn close-btn" title="Remove set" onClick={onRemove}>✘</button>
        <div className="compact-btn btn-colors-subtle drag-handle" title="Drag to reorder">⋮</div>
      </div>
    </div>
  );
}