import * as React from 'react';
import { Uuid } from '../types';
import { useUpdateSession } from '../api/hooks';

function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// A session only ever starts "now" (see StartSessionControl - no kind
// picker, no backdated creation), so this is the way to log something that
// actually happened earlier: start blank, fill it in from memory, then move
// it to the right day. Moving started_at shifts completed_at and every
// already-logged set by the same delta server-side (see patch_session in
// the backend), rather than collapsing them onto one timestamp, so sets a
// few minutes apart keep that same spacing after the whole session moves.
export function BackdateSessionControl({ session_id, started_at }: { session_id: Uuid; started_at: string }) {
  const [editing, setEditing] = React.useState(false);
  const updateSession = useUpdateSession();

  if (editing) {
    return (
      <input
        type="datetime-local"
        className="backdate-input"
        autoFocus
        defaultValue={toDatetimeLocalValue(started_at)}
        onBlur={(e) => {
          setEditing(false);
          const value = e.target.value;
          if (!value) return;
          const iso = new Date(value).toISOString();
          if (iso === new Date(started_at).toISOString()) return;
          updateSession.mutate({ id: session_id, patch: { started_at: iso } });
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    );
  }

  return (
    <button type="button" className="backdate-btn" onClick={() => setEditing(true)} disabled={updateSession.isPending}>
      Started {new Date(started_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
    </button>
  );
}
