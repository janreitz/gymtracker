import * as React from 'react';
import { flushSync } from 'react-dom';

// A row of numbers to scroll through sideways; the one in the middle counts.
// Sideways because the page scrolls the other way: an upright wheel in the
// middle of the screen would change weights whenever you scroll past it.
// Tapping a neighbour moves there, tapping the middle opens the keyboard.
const STEP = 84; // px per number, same as .wheel-item in style.css
const NEAR = 3; // how many numbers around the middle change size
const SETTLED_MS = 140;

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Wheel({
  name,
  hint,
  values,
  value,
  format,
  parse,
  inputMode,
  onChange,
  onTyped,
}: {
  name: string;
  hint: string;
  values: number[];
  value: number;
  format: (n: number) => string;
  parse: (text: string) => number | null;
  inputMode: 'decimal' | 'numeric' | 'text';
  onChange: (n: number) => void;
  onTyped: (n: number) => void;
}) {
  const track = React.useRef<HTMLDivElement>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const [typing, setTyping] = React.useState<string | null>(null);
  const moving = React.useRef(0);
  // Where a tap or key is taking it, so that the next one counts from there.
  const target = React.useRef<number | null>(null);
  const sized = React.useRef(new Set<HTMLElement>());
  const now = React.useRef({ values, value, typing, onChange });
  now.current = { values, value, typing, onChange };

  // Straight to the DOM: this runs for every frame of a scroll.
  const paint = React.useCallback(() => {
    const el = track.current;
    if (!el) return;
    const at = el.scrollLeft / STEP;
    const next = new Set<HTMLElement>();
    for (let i = Math.max(0, Math.floor(at) - NEAR); i <= Math.min(el.children.length - 1, Math.ceil(at) + NEAR); i++) {
      const item = el.children[i] as HTMLElement;
      const near = Math.max(0, 1 - Math.abs(i - at));
      item.style.transform = `scale(${0.48 + 0.52 * near})`;
      item.classList.toggle('is-middle', near > 0.5);
      next.add(item);
    }
    for (const item of sized.current) {
      if (next.has(item)) continue;
      item.style.transform = '';
      item.classList.remove('is-middle');
    }
    sized.current = next;
  }, []);

  const index = React.useMemo(
    () => values.reduce((best, v, i) => (Math.abs(v - value) < Math.abs(values[best] - value) ? i : best), 0),
    [values, value]
  );

  // Follow the value when it's changed from outside, never during a scroll.
  React.useLayoutEffect(() => {
    const el = track.current;
    if (!el || moving.current) return;
    if (Math.abs(el.scrollLeft - index * STEP) > 1) el.scrollLeft = index * STEP;
    paint();
  }, [index, values, paint, typing]);

  React.useEffect(() => () => clearTimeout(moving.current), []);

  // Pulling on past either end is "back" or "forward" to Chrome, which would
  // leave the workout; overscroll-behavior doesn't stop it in here.
  React.useEffect(() => {
    const el = track.current!;
    let from = 0;
    let fromY = 0;
    const onStart = (e: TouchEvent) => {
      from = e.touches[0].clientX;
      fromY = e.touches[0].clientY;
    };
    const onMove = (e: TouchEvent) => {
      const dx = e.touches[0].clientX - from;
      const atEnd = dx > 0 ? el.scrollLeft <= 0 : el.scrollLeft >= el.scrollWidth - el.clientWidth - 1;
      if (atEnd && e.cancelable && Math.abs(dx) > Math.abs(e.touches[0].clientY - fromY)) e.preventDefault();
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
    };
  }, []);

  const onScroll = () => {
    paint();
    const { values, value, typing, onChange } = now.current;
    if (typing !== null) return;
    clearTimeout(moving.current);
    moving.current = window.setTimeout(() => {
      moving.current = 0;
      target.current = null;
    }, SETTLED_MS);
    const next = values[Math.max(0, Math.min(values.length - 1, Math.round(track.current!.scrollLeft / STEP)))];
    if (next !== value) onChange(next);
  };

  const step = (by: number) => {
    target.current = Math.max(0, Math.min(values.length - 1, (target.current ?? index) + by));
    track.current?.scrollTo({ left: target.current * STEP, behavior: calm() ? 'auto' : 'smooth' });
  };

  // The field has to be there and focused within the tap itself, or iOS
  // doesn't open the keyboard.
  const type = (text: string, select: boolean) => {
    flushSync(() => setTyping(text));
    input.current?.focus();
    if (select) input.current?.select();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') step(1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') step(-1);
    else if (e.key === 'Enter') type(value ? format(value) : '', true);
    else if (/^\d$/.test(e.key)) type(e.key, false);
    else return;
    e.preventDefault();
  };

  const numbers = React.useMemo(
    () =>
      values.map((v) => (
        <span key={v} className={`wheel-item${format(v).length > 5 ? ' is-long' : ''}`}>
          {format(v)}
        </span>
      )),
    [values, format]
  );

  return (
    <div className="wheel">
      <div
        ref={track}
        className="wheel-track"
        role="spinbutton"
        tabIndex={0}
        aria-label={name}
        aria-valuenow={value}
        aria-valuetext={`${format(value)} ${hint}`}
        aria-valuemin={0}
        aria-valuemax={values[values.length - 1]}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const steps = Math.round((e.clientX - box.left - box.width / 2) / STEP);
          if (steps === 0) type(value ? format(value) : '', true);
          else step(steps);
        }}
      >
        {numbers}
      </div>
      {typing !== null && (
        <input
          ref={input}
          className="wheel-input"
          aria-label={name}
          inputMode={inputMode}
          autoComplete="off"
          enterKeyHint="done"
          value={typing}
          onChange={(e) => {
            setTyping(e.target.value);
            const n = parse(e.target.value);
            if (n !== null) onChange(n);
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          onBlur={() => {
            onTyped(value);
            setTyping(null);
          }}
        />
      )}
      <div className="wheel-hint">{hint}</div>
    </div>
  );
}
