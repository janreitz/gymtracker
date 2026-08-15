import * as React from 'react';
import { Exercise } from '../../types';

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
    <div>
      <div className="tags-container">
        {exercise.tags.map((tag) => (
          <div key={tag} className="tag">
            <span className="tag-label">{tag}</span>
            <button className="btn-remove-tag" aria-label={`Remove ${tag} tag`} onClick={() => onRemoveTag(tag)}>
              x
            </button>
          </div>
        ))}
      </div>

      <div className="form-row">
        <input
          type="text"
          className="exercise-name-input"
          placeholder="New Tag..."
          value={newTagValue}
          onChange={(e) => setNewTagValue(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        <button
          className="ok-btn"
          onClick={handleAddTag}
          disabled={!newTagValue.trim() || exercise.tags.includes(newTagValue.trim())}
        >
          Add Tag
        </button>
      </div>
    </div>
  );
}
