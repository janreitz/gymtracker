import * as React from 'react';
import { Uuid } from '../types';

interface PendingSetsContextValue {
  pendingIds: ReadonlySet<Uuid>;
  markConfirmed: (id: Uuid) => void;
}

const PendingSetsContext = React.createContext<PendingSetsContextValue>({
  pendingIds: new Set(),
  markConfirmed: () => {},
});

export function usePendingSets() {
  return React.useContext(PendingSetsContext);
}

// A prefilled set (see prefill.ts) is created through the same endpoint as
// any other set, so the backend has no notion of "not yet confirmed" - it's
// a real, fully logged row (with its own logged_by/logged_at) the instant
// it's created. This tracks the "still needs a look" distinction purely
// client-side: an id added here renders open for editing, same as a
// genuinely empty set, until the user explicitly confirms (or edits) it -
// restoring the pre-rewrite behavior where copying in last time's numbers
// didn't mean silently accepting them.
export function usePendingSetsState() {
  const [pendingIds, setPendingIds] = React.useState<Set<Uuid>>(new Set());

  const markPending = React.useCallback((ids: Uuid[]) => {
    if (ids.length === 0) return;
    setPendingIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      return next;
    });
  }, []);

  const markConfirmed = React.useCallback((id: Uuid) => {
    setPendingIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  return { pendingIds, markPending, markConfirmed };
}

export const PendingSetsProvider = PendingSetsContext.Provider;
