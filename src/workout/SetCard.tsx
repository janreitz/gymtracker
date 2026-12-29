import * as React from 'react';
import { formatClock, formatNumber } from '../format';
import { Uuid } from '../types';
import { Draft, Field, History, isEmpty, parseNumber, scale } from './sets';
import { Wheel } from './Wheel';

const NAMES: Record<Field, string> = { weight: 'Weight', reps: 'Reps', time: 'Time', distance: 'Distance' };
const KEYPADS = { weight: 'decimal', reps: 'numeric', time: 'text', distance: 'decimal' } as const;

// Shown once, the first time an exercise is done.
const KINDS: { label: string; fields: Field[] }[] = [
  { label: 'Weight & reps', fields: ['weight', 'reps'] },
  { label: 'Reps', fields: ['reps'] },
  { label: 'Time', fields: ['time'] },
  { label: 'Distance', fields: ['time', 'distance'] },
];

function unitOf(field: Field, draft: Draft): string {
  return { weight: draft.weightUnit, reps: 'reps', time: 'min:sec', distance: draft.distanceUnit }[field];
}

function NumberInput({ field, draft, last, history, onChange }: { field: Field; draft: Draft; last?: Draft; history: History; onChange: (n: number) => void }) {
  const unit = field === 'weight' ? draft.weightUnit : draft.distanceUnit;
  const grid = React.useMemo(() => scale(field, history, draft), [field, history, unit]);
  // Numbers between the steps: last time's, and whatever gets typed in.
  const [extra, setExtra] = React.useState<number[]>(() => [draft[field], ...(last ? [last[field]] : [])]);
  const values = React.useMemo(() => [...new Set([...grid, ...extra])].sort((a, b) => a - b), [grid, extra]);
  const format = field === 'time' ? formatClock : formatNumber;
  const changed = last !== undefined && last[field] !== draft[field];

  return (
    <Wheel
      name={NAMES[field]}
      hint={changed ? `${unitOf(field, draft)}, last ${format(last[field])}` : unitOf(field, draft)}
      values={values}
      value={draft[field]}
      format={format}
      parse={(text) => parseNumber(field, text)}
      inputMode={KEYPADS[field]}
      onChange={onChange}
      onTyped={(n) => !values.includes(n) && setExtra([...extra, n])}
    />
  );
}

// The one set being worked on. What's dialled in stays in here until `onDone`.
// With `onLeave` it's handed over as well when the card closes by itself, so
// that a set still to be done keeps its numbers; Cancel always drops them.
export function SetCard({
  id,
  initial,
  last,
  logged,
  fields: known,
  history,
  performers,
  performed_by,
  onDone,
  onLeave,
  onCancel,
  onDelete,
}: {
  id: string;
  initial: Draft;
  last?: Draft;
  logged: boolean;
  fields: Field[] | null;
  history: History;
  performers: { id: Uuid; name: string }[];
  performed_by: Uuid | undefined;
  onDone: (draft: Draft, performed_by: Uuid | undefined) => void;
  onLeave?: (draft: Draft) => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const [draft, setDraft] = React.useState(initial);
  const [by, setBy] = React.useState(performed_by);
  const [kind, setKind] = React.useState(0);
  const [extraFields, setExtraFields] = React.useState<Field[]>([]);
  const [noteOpen, setNoteOpen] = React.useState(initial.note !== '');
  const [ownWords, setOwnWords] = React.useState(false);
  const card = React.useRef<HTMLDivElement>(null);
  const change = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const base = known ?? KINDS[kind].fields;
  const fields = (['weight', 'reps', 'time', 'distance'] as Field[]).filter((f) => base.includes(f) || extraFields.includes(f) || draft[f] > 0);
  // A plate on the belt, metres on the rower: there when needed.
  const offer: Field | null = !known || fields.length !== 1 ? null : fields[0] === 'reps' ? 'weight' : 'distance';

  const before = React.useRef(initial);
  const latest = React.useRef({ draft, onLeave });
  latest.current = { draft, onLeave };
  const settled = React.useRef(false);
  React.useEffect(() => {
    const leave = () => !settled.current && latest.current.onLeave?.(latest.current.draft);
    // Locking the phone may be the last thing the page notices.
    const hide = () => document.visibilityState === 'hidden' && leave();
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      leave();
    };
  }, []);

  React.useEffect(() => {
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.current?.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  const chips = history.notes;
  const picked = chips.find((n) => n.toLowerCase() === draft.note.trim().toLowerCase());
  const writing = chips.length === 0 || ownWords || (draft.note !== '' && !picked);

  return (
    <div id={id} className="card set-card" ref={card}>
      {!known && (
        <div className="segmented">
          {KINDS.map((k, i) => (
            <button
              key={k.label}
              type="button"
              aria-pressed={kind === i}
              onClick={() => {
                setKind(i);
                change({ weight: 0, reps: 0, time: 0, distance: 0 });
              }}
            >
              {k.label}
            </button>
          ))}
        </div>
      )}

      {fields.map((field) => (
        <NumberInput key={field} field={field} draft={draft} last={last} history={history} onChange={(n) => change({ [field]: n })} />
      ))}

      {noteOpen && (
        <div className="set-note">
          {chips.length > 0 && (
            <div className="chips">
              {chips.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="chip"
                  aria-pressed={!ownWords && picked === n}
                  onClick={() => {
                    setOwnWords(false);
                    change({ note: !ownWords && picked === n ? '' : n });
                  }}
                >
                  {n}
                </button>
              ))}
              <button
                type="button"
                className="chip"
                aria-pressed={writing}
                onClick={() => {
                  setOwnWords(!writing);
                  change({ note: '' });
                }}
              >
                Other
              </button>
            </div>
          )}
          {writing && (
            <input className="line-input" aria-label="Note" placeholder="Note" autoComplete="off" value={draft.note} onChange={(e) => change({ note: e.target.value })} />
          )}
        </div>
      )}

      {performers.length > 1 && (
        <label className="set-by">
          Done by
          <select value={by} onChange={(e) => setBy(e.target.value)}>
            {performers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="set-actions">
        <button
          type="button"
          className="btn btn-cancel"
          onClick={() => {
            settled.current = true;
            // Locking the phone may have handed the numbers over already.
            onLeave?.(before.current);
            onCancel();
          }}
        >
          Cancel
        </button>
        {offer && (
          <button type="button" className="btn" onClick={() => setExtraFields([...extraFields, offer])}>
            {NAMES[offer]}
          </button>
        )}
        {!noteOpen && (
          <button type="button" className="btn" onClick={() => setNoteOpen(true)}>
            Note
          </button>
        )}
        {logged && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              settled.current = true;
              onDelete();
            }}
          >
            Delete
          </button>
        )}
        <button
          type="button"
          className="btn btn-ink"
          disabled={isEmpty(draft)}
          onClick={() => {
            settled.current = true;
            onDone(draft, by);
          }}
        >
          {logged ? 'Done' : 'Log set'}
        </button>
      </div>
    </div>
  );
}
