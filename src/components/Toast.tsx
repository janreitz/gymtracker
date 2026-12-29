import * as React from 'react';

// One line at the bottom of the screen. Anything that gets removed goes
// through here: it's gone from the screen right away, `commit` tells the
// server once Undo is no longer on offer.
export interface Toast {
  text: string;
  undo?: () => void;
  commit?: () => void;
}

const SHOWN_MS = 5000;

const ToastContext = React.createContext<{ show: (toast: Toast) => void; flush: () => void }>({ show: () => {}, flush: () => {} });

export const useToast = () => React.useContext(ToastContext);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = React.useState<Toast | null>(null);
  const current = React.useRef<Toast | null>(null);
  const timer = React.useRef(0);

  const api = React.useMemo(() => {
    const swap = (next: Toast | null) => {
      clearTimeout(timer.current);
      current.current = next;
      setToast(next);
    };
    const flush = () => {
      const gone = current.current;
      swap(null);
      gone?.commit?.();
    };
    const show = (next: Toast) => {
      flush();
      swap(next);
      timer.current = window.setTimeout(flush, SHOWN_MS);
    };
    const undo = () => {
      const gone = current.current;
      swap(null);
      gone?.undo?.();
    };
    return { show, flush, undo };
  }, []);

  React.useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && current.current?.commit && api.flush();
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [api]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-area" role="status">
        {toast && (
          <div className="toast">
            <span>{toast.text}</span>
            {toast.undo && (
              <button type="button" onClick={api.undo}>
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}
