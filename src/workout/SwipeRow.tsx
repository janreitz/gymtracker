import * as React from 'react';

// A row that can be tapped, and swiped left to remove: a short swipe shows
// the button, a long one does it right away. Undoing is up to onRemove.
const BUTTON = 96;
const FAR = 190;
const OUT_MS = 200;

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function SwipeRow({
  id,
  label,
  className = '',
  onTap,
  onRemove,
  expanded,
  children,
}: {
  id?: string;
  label: string;
  className?: string;
  onTap: () => void;
  onRemove?: () => void;
  expanded?: boolean;
  children: React.ReactNode;
}) {
  const [x, setX] = React.useState(0);
  const [dragging, setDragging] = React.useState(false);
  const grab = React.useRef<{ x: number; y: number; from: number; sideways: boolean | null } | null>(null);
  const at = React.useRef(0);
  const swipedAt = React.useRef(0);
  const row = React.useRef<HTMLDivElement>(null);
  const move = (to: number) => {
    at.current = to;
    setX(to);
  };

  // Touching anything else puts the row back.
  React.useEffect(() => {
    if (x === 0 || dragging) return;
    const back = (e: PointerEvent) => !row.current?.contains(e.target as Node) && move(0);
    document.addEventListener('pointerdown', back);
    return () => document.removeEventListener('pointerdown', back);
  }, [x, dragging]);

  const release = () => {
    const g = grab.current;
    grab.current = null;
    if (!g?.sideways) return;
    setDragging(false);
    swipedAt.current = Date.now();
    if (at.current < -FAR && onRemove) {
      // Slides out first: taking the row away under a finger that's still
      // lifting makes browsers drop the next tap, which may well be Undo.
      move(-window.innerWidth);
      setTimeout(onRemove, calm() ? 30 : OUT_MS);
    } else move(at.current < -BUTTON / 2 ? -BUTTON : 0);
  };

  return (
    <div ref={row} id={id} className={`swipe${x < 0 ? ' is-out' : ''}${x < -FAR ? ' is-far' : ''}`}>
      {x < 0 && onRemove && (
        <button type="button" className="swipe-action" onClick={onRemove}>
          {label}
        </button>
      )}
      <button
        type="button"
        className={`swipe-row ${className}`}
        aria-expanded={expanded}
        style={{ transform: x ? `translateX(${x}px)` : undefined, transition: dragging || calm() ? 'none' : undefined }}
        onClick={() => {
          if (Date.now() - swipedAt.current < 350) return;
          if (x !== 0) move(0);
          else onTap();
        }}
        onKeyDown={(e) => (e.key === 'Delete' || e.key === 'Backspace') && onRemove?.()}
        onPointerDown={(e) => (grab.current = { x: e.clientX, y: e.clientY, from: at.current, sideways: null })}
        onPointerMove={(e) => {
          const g = grab.current;
          if (!g || !onRemove) return;
          const dx = e.clientX - g.x;
          const dy = e.clientY - g.y;
          if (g.sideways === null) {
            if (Math.hypot(dx, dy) < 8) return;
            g.sideways = Math.abs(dx) > Math.abs(dy);
            if (g.sideways) {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(true);
            }
          }
          if (g.sideways) move(Math.min(0, g.from + dx));
        }}
        onPointerUp={release}
        onPointerCancel={() => {
          grab.current = null;
          setDragging(false);
          move(0);
        }}
      >
        {children}
      </button>
    </div>
  );
}
