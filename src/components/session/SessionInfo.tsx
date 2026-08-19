import { WorkoutSession } from '../../types';
import { useSessionTemplate } from '../../api/hooks';

export function SessionInfo({ session }: { session: WorkoutSession }) {
  const { data: template } = useSessionTemplate(session.template_id ?? undefined);
  const started_at = new Date(session.started_at);

  return (
    <div className="info-container">
      <span className="session-time-info">{`📅 ${started_at.toLocaleString()} `}</span>

      {session.template_id && <span className="session-template-info">📋 {template ? template.name : '...'}</span>}

      {session.collaborators.length > 0 && (
        <span className="session-participants-info">
          👥 {session.collaborators.map((c) => c.display_name).join(', ')}
        </span>
      )}
    </div>
  );
}
