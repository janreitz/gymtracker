import * as React from 'react';

// Fired by SetItem right after SetEditor reports a save that beat the
// all-time e1RM for that exercise (see SetEditor's handleSave). Pure CSS
// animation driven by per-piece custom properties computed once in JS
// (Math.cos/sin here rather than CSS trig functions, for older-Safari
// safety) - no animation/confetti library, just a handful of positioned
// spans.
const PIECE_COLORS = ['var(--amber)', 'var(--teal)', 'var(--ink)'];
const PIECE_COUNT = 14;

function makePieces() {
  return Array.from({ length: PIECE_COUNT }, (_, i) => {
    const angle = (Math.PI * 2 * i) / PIECE_COUNT + (Math.random() * 0.5 - 0.25);
    const distance = 26 + Math.random() * 22;
    return {
      id: i,
      dx: Math.cos(angle) * distance,
      dy: Math.sin(angle) * distance + 14, // + gravity drift
      rotate: Math.round(Math.random() * 360),
      delay: Math.round(Math.random() * 70),
      color: PIECE_COLORS[i % PIECE_COLORS.length],
    };
  });
}

export function PrCelebration() {
  const pieces = React.useMemo(makePieces, []);

  return (
    <div className="pr-celebration" aria-hidden="true">
      {pieces.map((p) => (
        <span
          key={p.id}
          className="pr-confetti-piece"
          style={
            {
              background: p.color,
              '--dx': `${p.dx}px`,
              '--dy': `${p.dy}px`,
              '--rotate': `${p.rotate}deg`,
              animationDelay: `${p.delay}ms`,
            } as React.CSSProperties
          }
        />
      ))}
      <span className="pr-celebration-label">New PR!</span>
    </div>
  );
}
