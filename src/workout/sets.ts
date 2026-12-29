import { CreateSetInput } from '../api/client';
import { calculate1RM } from '../analysis/metrics';
import {
  convertDistanceToMeters,
  convertKgToDisplayUnit,
  convertMetersToDisplayUnit,
  convertWeightToKg,
  formatClock,
  formatNumber,
} from '../format';
import { Exercise, ExerciseSet, LoggedExercise, Uuid, WorkoutSession } from '../types';

export type Field = 'weight' | 'reps' | 'time' | 'distance';

// A set as it's shown and edited: numbers in display units, 0 for "none".
export interface Draft {
  weight: number;
  weightUnit: string;
  reps: number;
  time: number;
  distance: number;
  distanceUnit: string;
  note: string;
}

// A set that's still to be done. Only ever lives on this device (see
// usePlans) - the server hears about a set once it's logged, so nothing
// unconfirmed can end up in the log.
export interface PlannedSet {
  id: string;
  draft: Draft;
  last?: Draft;
  // The time it was logged with, once sent (see isLogged).
  sentAt?: string;
}

const round = (n: number) => Math.round(n * 100) / 100;

export function toDraft(set?: Partial<ExerciseSet>): Draft {
  const weightUnit = set?.weight_display_unit ?? 'kg';
  const distanceUnit = set?.distance_display_unit ?? 'km';
  return {
    weight: round(convertKgToDisplayUnit(set?.weight_kg ?? 0, weightUnit)),
    weightUnit,
    reps: set?.reps ?? 0,
    time: set?.duration_seconds ?? 0,
    distance: round(convertMetersToDisplayUnit(set?.distance_meters ?? 0, distanceUnit)),
    distanceUnit,
    note: set?.notes ?? '',
  };
}

// The server's PATCH keeps the old value for anything missing or null, so
// taking a value away from an existing set has to be sent as 0 or ''.
export function toInput(draft: Draft, existing?: ExerciseSet): CreateSetInput {
  const note = draft.note.trim();
  return {
    weight_kg: draft.weight ? convertWeightToKg(draft.weight, draft.weightUnit) : existing?.weight_kg ? 0 : undefined,
    weight_display_unit: draft.weight ? draft.weightUnit : undefined,
    reps: draft.reps || (existing?.reps ? 0 : undefined),
    duration_seconds: draft.time || (existing?.duration_seconds ? 0 : undefined),
    duration_display_unit: draft.time ? 'm' : undefined,
    distance_meters: draft.distance ? convertDistanceToMeters(draft.distance, draft.distanceUnit) : existing?.distance_meters ? 0 : undefined,
    distance_display_unit: draft.distance ? draft.distanceUnit : undefined,
    notes: note || (existing?.notes ? '' : undefined),
  };
}

export const isEmpty = (d: Draft) => !d.reps && !d.time && !d.distance;
export const sameDraft = (a: Draft, b: Draft) =>
  a.weight === b.weight && a.reps === b.reps && a.time === b.time && a.distance === b.distance && a.note.trim() === b.note.trim();

// "70 kg × 6", "8 reps", "5:00", "41:00, 7.2 km"
export function describe(d: Draft): string {
  const count = d.reps ? (d.weight ? String(d.reps) : `${d.reps} ${d.reps === 1 ? 'rep' : 'reps'}`) : '';
  const time = d.time ? formatClock(d.time) : '';
  const effort = [count, time].filter(Boolean).join(', ');
  const load = d.weight ? `${formatNumber(d.weight)} ${d.weightUnit}` : '';
  const distance = d.distance ? `${formatNumber(d.distance)} ${d.distanceUnit}` : '';
  return [[load, effort].filter(Boolean).join(' × '), distance].filter(Boolean).join(', ') || 'Empty set';
}

// The same for the one-line summary of an exercise: "70×6", "8 green"
export function describeShort(d: Draft, note: boolean): string {
  if (!d.reps || d.time || d.distance) return describe(d);
  return `${d.weight ? `${formatNumber(d.weight)}×` : ''}${d.reps}${note && d.note ? ` ${d.note}` : ''}`;
}

export interface History {
  last: ExerciseSet[];
  lastAt: string | null;
  // Best estimated one-rep max before this workout, null without one.
  best: number | null;
  // Notes that keep coming back for this exercise, e.g. the band on pull-ups.
  notes: string[];
  // Whether those are part of the plan (a band) rather than remarks.
  carryNotes: boolean;
  weights: number[];
  used: Set<Field>;
}

const NOTE_WORKOUTS = 30;
const NOTE_REPEATS = 3;
const NOTE_LENGTH = 16;
const NOTE_CHOICES = 5;
const CARRY_SHARE = 0.3;

export function usedFields(sets: ExerciseSet[]): Set<Field> {
  const used = new Set<Field>();
  for (const s of sets) {
    if (s.weight_kg) used.add('weight');
    if (s.weight_kg || s.reps) used.add('reps');
    if (s.duration_seconds) used.add('time');
    if (s.distance_meters) used.add('distance');
  }
  return used;
}

export const e1rm = (s: ExerciseSet) => (s.weight_kg && s.reps ? calculate1RM(s.weight_kg, s.reps) : 0);

export const isBy = (set: ExerciseSet, user_id: Uuid) => set.performed_by === undefined || set.performed_by === user_id;

// Only the user's own sets: a shared workout also has the other person's.
export function exerciseHistory(sessions: WorkoutSession[], exercise_id: Uuid, session: WorkoutSession, user_id: Uuid): History {
  const start = Date.parse(session.started_at);
  const earlier = sessions
    .filter((s) => s.id !== session.id && s.completed_at !== null && Date.parse(s.started_at) < start)
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
    .map((s) => ({ at: s.started_at, sets: s.exercises.filter((le) => le.exercise_id === exercise_id).flatMap((le) => le.sets.filter((set) => isBy(set, user_id))) }))
    .filter((s) => s.sets.length > 0);
  const all = earlier.flatMap((s) => s.sets);

  const recent = earlier.slice(0, NOTE_WORKOUTS).flatMap((s) => s.sets);
  const byNote = new Map<string, { text: string; count: number }>();
  for (const s of recent) {
    const text = s.notes?.trim();
    if (!text || text.length > NOTE_LENGTH) continue;
    const seen = byNote.get(text.toLowerCase());
    if (seen) seen.count++;
    else byNote.set(text.toLowerCase(), { text, count: 1 });
  }
  const recurring = [...byNote.values()].filter((n) => n.count >= NOTE_REPEATS).sort((a, b) => b.count - a.count);

  return {
    last: earlier[0]?.sets ?? [],
    lastAt: earlier[0]?.at ?? null,
    best: all.reduce((max, s) => Math.max(max, e1rm(s)), 0) || null,
    notes: recurring.slice(0, NOTE_CHOICES).map((n) => n.text),
    carryNotes: recurring.reduce((sum, n) => sum + n.count, 0) >= recent.length * CARRY_SHARE && recurring.length > 0,
    weights: all.flatMap((s) => (s.weight_kg ? [s.weight_kg] : [])),
    used: usedFields(all),
  };
}

// The sets of last time that haven't been matched by a logged one yet. Ids
// are derived rather than random, so they stay the same between renders.
export function planFromHistory(history: History, le: LoggedExercise, done: number): PlannedSet[] {
  if (history.last.length === 0) return done === 0 ? [{ id: `${le.id}-0`, draft: toDraft() }] : [];
  const known = history.notes.map((n) => n.toLowerCase());
  return history.last.slice(done).map((s, i) => {
    const last = toDraft(s);
    const keep = history.carryNotes && known.includes(last.note.trim().toLowerCase());
    return { id: `${le.id}-${done + i}`, draft: { ...last, note: keep ? last.note : '' }, last };
  });
}

// Which numbers a set of this exercise has: whatever it had last time, else
// ever, else what the library says. null when there's nothing to go by.
export function fieldsFor(exercise: Exercise | undefined, history: History, sets: ExerciseSet[]): Field[] | null {
  const order: Field[] = ['weight', 'reps', 'time', 'distance'];
  const now = usedFields([...history.last, ...sets]);
  const used = now.size > 0 ? now : history.used;
  if (used.size > 0) return order.filter((f) => used.has(f));
  if (exercise?.kind === 'strength') return ['weight', 'reps'];
  if (exercise?.kind === 'cardio') return ['time', 'distance'];
  return null;
}

const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.floor((to - from) / step + 1e-9) + 1 }, (_, i) => round(from + i * step));

// The numbers to scroll through, 0 first.
export function scale(field: Field, history: History, draft: Draft): number[] {
  if (field === 'reps') return range(0, 100, 1);
  if (field === 'time') return [...range(0, 175, 5), ...range(180, 585, 15), ...range(600, 3540, 60), ...range(3600, 10800, 300)];
  if (field === 'distance') return draft.distanceUnit === 'm' ? range(0, 10000, 100) : [...range(0, 19.9, 0.1), ...range(20, 50, 0.5)];
  // Plates go up in 2.5, dumbbells and cable stacks often don't: take the
  // coarsest step that fits most of what was lifted before.
  const weights = history.weights.map((kg) => round(convertKgToDisplayUnit(kg, draft.weightUnit)));
  const fits = (step: number) => weights.filter((w) => Math.abs(w / step - Math.round(w / step)) < 0.01).length >= weights.length * 0.8;
  const step = [2.5, 2, 1].find(fits) ?? 0.5;
  const top = Math.max(100, ...weights.map((w) => w * 1.5), draft.weight * 1.5);
  return [...new Set([...range(0, top, step), ...weights])].sort((a, b) => a - b);
}

// Number typed by hand. A German keypad has a comma instead of a point, and
// a time can be "1:30" or plain seconds.
export function parseNumber(field: Field, text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!t) return 0;
  if (field === 'time') {
    const parts = t.split(':').map(Number);
    if (parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    return Math.round(parts.reduce((sum, n) => sum * 60 + n, 0));
  }
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return null;
  return field === 'reps' ? Math.round(n) : round(n);
}
