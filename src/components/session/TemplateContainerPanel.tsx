import * as React from 'react';
import { Uuid } from '../../types';
import { useCreateSession, useCreateSessionTemplate, useSessionTemplates, useSessions } from '../../api/hooks';
import { TemplateListElement } from './TemplateListElement';

export function TemplateContainerPanel({
  onEditTemplate,
  onSessionStarted,
}: {
  onEditTemplate: (template_id: Uuid) => void;
  onSessionStarted: (session_id: Uuid) => void;
}) {
  const { data: templates } = useSessionTemplates();
  const { data: sessions } = useSessions();
  const createTemplate = useCreateSessionTemplate();
  const createSession = useCreateSession();
  const [isDetailsOpen, setIsDetailsOpen] = React.useState(false);

  if (!templates) return null;

  const templateIdsInUse = new Set((sessions ?? []).map((s) => s.template_id).filter((id): id is Uuid => id !== null));

  return (
    <div className="container">
      <h3 className="container-header">Plans</h3>

      <div className="compact-button-row">
        <button
          className="compact-btn btn-colors-subtle"
          style={{ fontWeight: 'bolder' }}
          onClick={async () => {
            const template = await createTemplate.mutateAsync({ name: '' });
            onEditTemplate(template.id);
          }}
        >
          ➕
        </button>
      </div>

      {templates.length > 0 && (
        <details
          className="content-details"
          open={isDetailsOpen}
          onToggle={(e) => setIsDetailsOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary>{templates.length} session plans</summary>
          {isDetailsOpen && (
            <div className="content-list">
              {templates.map((template) => (
                <TemplateListElement
                  key={template.id}
                  template={template}
                  isInUse={templateIdsInUse.has(template.id)}
                  onStart={async () => {
                    const session = await createSession.mutateAsync({ template_id: template.id });
                    onSessionStarted(session.id);
                  }}
                  onEdit={() => onEditTemplate(template.id)}
                />
              ))}
            </div>
          )}
        </details>
      )}
    </div>
  );
}
