import { Uuid, WorkoutSession } from '../../types';
import { useSessionTemplate } from '../../api/hooks';

function formatSessionDate(date: Date): string {
  return date
    .toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    .toUpperCase()
    .replace(',', '');
}

function RecentSessionRow({ session, onSelect }: { session: WorkoutSession; onSelect: (session_id: Uuid) => void }) {
  const { data: template } = useSessionTemplate(session.template_id ?? undefined);
  const minutes = session.completed_at
    ? Math.round((new Date(session.completed_at).getTime() - new Date(session.started_at).getTime()) / 60000)
    : null;

  return (
    <li onClick={() => onSelect(session.id)}>
      <div className="recent-main">
        <span className="recent-date">{formatSessionDate(new Date(session.started_at))}</span>
        <span className="recent-meta">
          {template ? `${template.name} · ` : ''}
          {minutes !== null ? `${minutes} min` : ''}
        </span>
      </div>
      <span className="chev">&rsaquo;</span>
    </li>
  );
}

export function RecentSessions({ sessions, onSelect }: { sessions: WorkoutSession[]; onSelect: (session_id: Uuid) => void }) {
  if (sessions.length === 0) {
    return <p className="empty-state-text">No completed sessions yet.</p>;
  }

  return (
    <ul className="recent-list">
      {sessions.map((session) => (
        <RecentSessionRow key={session.id} session={session} onSelect={onSelect} />
      ))}
    </ul>
  );
}
