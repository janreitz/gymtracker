import * as React from 'react';
import { useSessionTemplates } from '../api/hooks';
import { HeartRatePanel, useLiveHeartRate } from '../components/session/HeartRateMonitor';
import { formatMinutes } from '../format';
import { WorkoutSession } from '../types';
import { Back, Heart } from './icons';

function useTitle(session: WorkoutSession, otherwise: string): string {
  const { data: templates } = useSessionTemplates();
  return templates?.find((t) => t.id === session.template_id)?.name || otherwise;
}

// There's no way back to Home from here other than finishing: leaving takes
// this header away, and with it the connection to the heart rate monitor.
export function LiveHeader({
  session,
  progress,
  finishing,
  onFinish,
}: {
  session: WorkoutSession;
  progress: number;
  finishing: boolean;
  onFinish: () => void;
}) {
  const title = useTitle(session, 'Workout');
  const heart = useLiveHeartRate(session);
  const [heartOpen, setHeartOpen] = React.useState(false);
  const [now, setNow] = React.useState(Date.now);
  const header = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(interval);
  }, []);

  // Typing somewhere else means the keyboard is up, and there's no room left.
  React.useEffect(() => {
    if (!heartOpen) return;
    const onFocus = (e: FocusEvent) =>
      e.target instanceof HTMLInputElement && !header.current?.contains(e.target) && setHeartOpen(false);
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, [heartOpen]);

  return (
    <header className="workout-header" ref={header}>
      <div className="workout-bar">
        <h1 className="cut">{title}</h1>
        <span className="workout-time">{formatMinutes(now - Date.parse(session.started_at))}</span>
        {heart.isSupported && (
          <button
            type="button"
            className={`heart${heart.overTarget ? ' is-over' : ''}`}
            aria-label={heart.connected ? `Heart rate ${heart.bpm ?? ''}` : 'Heart rate'}
            aria-expanded={heartOpen}
            onClick={() => setHeartOpen(!heartOpen)}
          >
            <Heart />
            {heart.connected && (heart.bpm ?? '–')}
          </button>
        )}
        <button type="button" className="btn" disabled={finishing} onClick={onFinish}>
          Finish
        </button>
      </div>
      {heartOpen && heart.isSupported && <HeartRatePanel heart={heart} session={session} />}
      <div className="progress">
        <div style={{ transform: `scaleX(${progress})` }} />
      </div>
    </header>
  );
}

export function PastHeader({ session, onBack }: { session: WorkoutSession; onBack: () => void }) {
  const title = useTitle(session, 'Workout');
  const day = new Date(session.started_at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <header className="workout-header is-past">
      <div className="workout-bar">
        <button type="button" className="icon-button" aria-label="Back" onClick={onBack}>
          <Back />
        </button>
        <h1 className="cut">{title}</h1>
        <span className="aside">{day}</span>
      </div>
    </header>
  );
}
