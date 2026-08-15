import { SessionTemplate } from '../../types';
import { useDeleteSessionTemplate } from '../../api/hooks';
import { ExerciseDetails } from './ExerciseDetails';
import { CollaboratorsPanel } from '../collaborators/CollaboratorsPanel';

export function TemplateListElement({
  template,
  isInUse,
  onStart,
  onEdit,
}: {
  template: SessionTemplate;
  isInUse: boolean;
  onStart: () => void;
  onEdit: () => void;
}) {
  const deleteTemplate = useDeleteSessionTemplate();

  return (
    <div className="list-item list-item--compact">
      <div className="item-header-wrapper">
        <div className="item-header">
          <div className="item-title-text">{template.name}</div>
        </div>
      </div>

      <div className="compact-button-row">
        <button className="compact-btn ok-btn" title="Start session" onClick={onStart}>
          ▶
        </button>
        <button className="compact-btn btn-colors-subtle" title="Edit" onClick={onEdit}>
          ✏️
        </button>
        {!isInUse && (
          <button
            className="compact-btn close-btn"
            title="Remove template"
            onClick={() => deleteTemplate.mutate(template.id)}
          >
            ✘
          </button>
        )}
      </div>

      <ExerciseDetails exercises={template.exercises} kind="template" session={null} />
      <CollaboratorsPanel resource={{ type: 'template', id: template.id }} />
    </div>
  );
}
