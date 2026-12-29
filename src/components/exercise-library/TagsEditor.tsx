import * as React from 'react';
import { Exercise } from '../../types';
import { Cross } from '../../workout/icons';

export function TagsEditor({
  exercise,
  onAddTag,
  onRemoveTag,
}: {
  exercise: Exercise;
  onAddTag: (tag: string) => void;
  onRemoveTag: (tag: string) => void;
}) {
  const [newTagValue, setNewTagValue] = React.useState('');

  const handleAddTag = () => {
    const newTag = newTagValue.trim();
    if (newTag && !exercise.tags.includes(newTag)) {
      onAddTag(newTag);
      setNewTagValue('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddTag();
    }
  };

  return (
    <div className="stack">
      {exercise.tags.length > 0 && (
        <div className="chips">
          {exercise.tags.map((tag) => (
            <button key={tag} type="button" className="chip" aria-label={`Remove ${tag}`} onClick={() => onRemoveTag(tag)}>
              {tag}
              <Cross />
            </button>
          ))}
        </div>
      )}
      <div className="button-row">
        <input
          className="line-input"
          aria-label="New tag"
          placeholder="New tag"
          autoComplete="off"
          enterKeyHint="done"
          value={newTagValue}
          onChange={(e) => setNewTagValue(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        <button type="button" className="btn" onClick={handleAddTag} disabled={!newTagValue.trim() || exercise.tags.includes(newTagValue.trim())}>
          Add
        </button>
      </div>
    </div>
  );
}
