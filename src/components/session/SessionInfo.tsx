import { WorkoutSession } from '../../types';
import { useSessionTemplate } from '../../api/hooks';

export function SessionInfo({ session }: { session: WorkoutSession }) {
  const { data: template } = useSessionTemplate(session.templateId ?? undefined);
  const startedAt = new Date(session.startedAt);

  return (
    <div className="info-container">
      <span className="session-time-info">{`📅 ${startedAt.toLocaleString()} `}</span>

      {session.templateId && <span className="session-template-info">📋 {template ? template.name : '...'}</span>}

      {session.collaborators.length > 0 && (
        <span className="session-participants-info">
          👥 {session.collaborators.map((c) => c.displayName).join(', ')}
        </span>
      )}
    </div>
  );
}
