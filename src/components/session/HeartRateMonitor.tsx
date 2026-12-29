import * as React from 'react';
import { WorkoutSession } from '../../types';
import { useAddHeartRateSamples } from '../../api/hooks';
import { useHeartRateMonitor, HeartRateReading } from '../../bluetooth/useHeartRateMonitor';
import { useWakeLock } from '../../bluetooth/useWakeLock';
import { HrChart } from './HrChart';

// Buffers BLE readings locally and flushes them to the backend in batches
// rather than posting on every notification (a HRM notifies roughly once
// per second) - keeps this from hammering the API during a long session.
const FLUSH_INTERVAL_MS = 10_000;

// Max HR is per-viewer, not per-account: nothing on the backend models it,
// and unlike weight/reps it's not really "workout data" so much as a
// personal constant used only to color zones client-side. localStorage
// (like the BLE pairing itself, which is inherently per-device) is enough -
// see the "minimal deps, hand-rolled" preference on bigger persistence.
const MAX_HR_STORAGE_KEY = 'gymtracker-max-hr-bpm';
const DEFAULT_MAX_HR = 190;

function readStoredMaxHr(): number {
  try {
    const raw = localStorage.getItem(MAX_HR_STORAGE_KEY);
    const parsed = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_HR;
  } catch {
    return DEFAULT_MAX_HR;
  }
}

function useMaxHeartRate(): [number, (bpm: number) => void] {
  const [maxHr, setMaxHrState] = React.useState(readStoredMaxHr);
  const setMaxHr = React.useCallback((bpm: number) => {
    setMaxHrState(bpm);
    try {
      localStorage.setItem(MAX_HR_STORAGE_KEY, String(bpm));
    } catch {
      // localStorage unavailable (private browsing etc.) - just keep it in memory for this load
    }
  }, []);
  return [maxHr, setMaxHr];
}

// A separate ceiling from maxHr above: maxHr is "my physiological max, used
// to compute zone %", set-and-forget. This is "don't let me go over N right
// now" - a per-session training target (classically Zone 2: easy enough to
// hold a conversation, easy to drift past without noticing). Same
// per-viewer/localStorage reasoning applies. Kept armable separately from
// the bpm value so a target of 145 sticks around across sessions without
// nagging on every strength session where it isn't relevant.
const ALERT_BPM_STORAGE_KEY = 'gymtracker-hr-alert-bpm';
const ALERT_ARMED_STORAGE_KEY = 'gymtracker-hr-alert-armed';
const DEFAULT_ALERT_BPM = 150;
// Once triggered, keep reminding at this cadence for as long as bpm stays
// over target, rather than a single beep that's easy to miss mid-set - but
// not so often it turns a run into a metronome.
const ALERT_REPEAT_MS = 20_000;

function readStoredAlertBpm(): number {
  try {
    const raw = localStorage.getItem(ALERT_BPM_STORAGE_KEY);
    const parsed = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_ALERT_BPM;
  } catch {
    return DEFAULT_ALERT_BPM;
  }
}

function readStoredAlertArmed(): boolean {
  try {
    return localStorage.getItem(ALERT_ARMED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function useAlertSettings(): [number, (bpm: number) => void, boolean, (armed: boolean) => void] {
  const [alertBpm, setAlertBpmState] = React.useState(readStoredAlertBpm);
  const [alertArmed, setAlertArmedState] = React.useState(readStoredAlertArmed);

  const setAlertBpm = React.useCallback((bpm: number) => {
    setAlertBpmState(bpm);
    try {
      localStorage.setItem(ALERT_BPM_STORAGE_KEY, String(bpm));
    } catch {
      // localStorage unavailable - keep it in memory for this load
    }
  }, []);
  const setAlertArmed = React.useCallback((armed: boolean) => {
    setAlertArmedState(armed);
    try {
      localStorage.setItem(ALERT_ARMED_STORAGE_KEY, armed ? '1' : '0');
    } catch {
      // localStorage unavailable - keep it in memory for this load
    }
  }, []);

  return [alertBpm, setAlertBpm, alertArmed, setAlertArmed];
}

// Hand-rolled beep via Web Audio rather than shipping an audio file - two
// short tones read as "alert" without needing an asset. Browsers refuse to
// run an AudioContext until it's been started from a user gesture, so the
// context is created lazily (on the armed-toggle click, itself a gesture)
// and kept around: later beeps fired from the bpm-watching effect below are
// not gestures themselves, but resuming an already-unlocked context works
// fine without one.
function useAlertSound() {
  const ctxRef = React.useRef<AudioContext | null>(null);

  const unlock = React.useCallback(() => {
    try {
      if (!ctxRef.current) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        ctxRef.current = new Ctor();
      }
      if (ctxRef.current.state === 'suspended') ctxRef.current.resume();
    } catch {
      // Web Audio unavailable - the visual "over target" indicator still works
    }
  }, []);

  const beep = React.useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx) return;
    // WebKit auto-suspends an idle AudioContext after a few seconds of
    // silence, which is exactly the gap between alerts here - resuming
    // programmatically (not from a gesture) is fine once it's been
    // unlocked by a gesture at least once, which `unlock` above handles.
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    // Two quick tones instead of one, so it reads as an alert rather than a
    // stray UI click.
    [0, 0.18].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.35, now + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.16);
    });
  }, []);

  return { unlock, beep };
}

// 5-zone model as a fraction of max HR - the standard scheme.
const HR_ZONES = [
  { zone: 1, label: 'recovery', from: 0.5 },
  { zone: 2, label: 'easy', from: 0.6 },
  { zone: 3, label: 'aerobic', from: 0.7 },
  { zone: 4, label: 'threshold', from: 0.8 },
  { zone: 5, label: 'max', from: 0.9 },
] as const;

function zoneForPct(pct: number) {
  for (let i = HR_ZONES.length - 1; i >= 0; i--) {
    if (pct >= HR_ZONES[i].from) return HR_ZONES[i];
  }
  return HR_ZONES[0];
}

// Everything that has to keep running while the panel is closed: the
// connection itself (it drops when this unmounts, so it lives in the header
// of the workout), saving the readings, and the alert.
export function useLiveHeartRate(session: WorkoutSession) {
  const addSamples = useAddHeartRateSamples(session.id);
  const bufferRef = React.useRef<HeartRateReading[]>([]);

  const flush = React.useCallback(() => {
    if (bufferRef.current.length === 0) return;
    const batch = bufferRef.current;
    bufferRef.current = [];
    addSamples.mutate(batch);
  }, [addSamples.mutate]);

  const handleReading = React.useCallback((reading: HeartRateReading) => {
    bufferRef.current.push(reading);
  }, []);

  const monitor = useHeartRateMonitor(handleReading);
  const { connected, bpm } = monitor;

  // Screen-locking is what stops BLE notifications from being processed in
  // the first place (see useWakeLock.ts) - only worth holding while a
  // monitor is actually connected and streaming.
  useWakeLock(connected);

  React.useEffect(() => {
    if (!connected) return;
    const interval = setInterval(flush, FLUSH_INTERVAL_MS);
    return () => {
      clearInterval(interval);
      flush();
    };
  }, [connected, flush]);

  const [maxHr, setMaxHr] = useMaxHeartRate();
  const [alertBpm, setAlertBpm, alertArmed, setAlertArmed] = useAlertSettings();
  const { unlock, beep } = useAlertSound();

  // The armed toggle's own click is a gesture, but "armed" is persisted -
  // reopening the app with it already on means that click never happens
  // again, so the AudioContext would never get created and every later
  // beep() would silently no-op forever. Unlocking on the first tap
  // anywhere covers that case without needing to re-toggle anything.
  React.useEffect(() => {
    if (!connected) return;
    document.addEventListener('pointerdown', unlock, { once: true });
    return () => document.removeEventListener('pointerdown', unlock);
  }, [connected, unlock]);

  const overTarget = connected && alertArmed && bpm !== null && bpm > alertBpm;

  // Beeps once on the rising edge (crossing from at/under to over target),
  // then keeps reminding every ALERT_REPEAT_MS for as long as it stays over
  // - a single beep is easy to miss mid-set or mid-stride. Dropping back
  // under target re-arms the edge, so the next crossing beeps immediately
  // again rather than waiting out the repeat interval.
  const wasOverRef = React.useRef(false);
  const lastBeepAtRef = React.useRef(0);
  React.useEffect(() => {
    if (!overTarget) {
      wasOverRef.current = false;
      return;
    }
    const now = Date.now();
    if (!wasOverRef.current || now - lastBeepAtRef.current >= ALERT_REPEAT_MS) {
      beep();
      lastBeepAtRef.current = now;
    }
    wasOverRef.current = true;
  }, [overTarget, bpm, beep]);

  const toggleAlert = () => {
    if (!alertArmed) unlock();
    setAlertArmed(!alertArmed);
  };

  const zone = bpm !== null ? zoneForPct(bpm / maxHr) : null;
  return { ...monitor, zone, maxHr, setMaxHr, alertBpm, setAlertBpm, alertArmed, toggleAlert, overTarget };
}

export type LiveHeartRate = ReturnType<typeof useLiveHeartRate>;

// "Max 190 bpm": the number itself is the field.
function BpmField({ label, value, onChange }: { label: string; value: number; onChange: (bpm: number) => void }) {
  return (
    <label className="hr-field">
      {label}
      <input
        key={value}
        inputMode="numeric"
        autoComplete="off"
        enterKeyHint="done"
        defaultValue={value}
        onFocus={(e) => e.target.select()}
        onBlur={(e) => {
          const bpm = parseInt(e.target.value, 10);
          if (Number.isFinite(bpm) && bpm > 0) onChange(bpm);
          else e.target.value = String(value);
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </label>
  );
}

function ZoneBar({ zone }: { zone: LiveHeartRate['zone'] }) {
  return (
    <div className="hr-zones" aria-hidden="true">
      {HR_ZONES.map((z) => (
        <span key={z.zone} className={z.zone === zone?.zone ? 'is-now' : ''} />
      ))}
    </div>
  );
}

// Opened from the heart in the workout header.
export function HeartRatePanel({ heart, session }: { heart: LiveHeartRate; session: WorkoutSession }) {
  // Full-viewport readout for when the phone's on the floor (deadlifts,
  // rack pulls) rather than in hand - same bpm/zone data, just big enough
  // to read standing over it.
  const [big, setBig] = React.useState(false);
  const { connected, bpm, zone, overTarget, alertBpm, alertArmed } = heart;

  if (!connected) {
    return (
      <div className="hr-panel">
        <button type="button" className="btn btn-ink btn-wide" onClick={heart.connect}>
          Connect heart rate monitor
        </button>
        <p className="hint">Keeps your screen on while connected, so readings don’t stop when it would otherwise lock.</p>
        {heart.error && <p className="error-text">{heart.error}</p>}
      </div>
    );
  }

  const zoneText = zone && `Zone ${zone.zone}, ${zone.label}`;

  if (big) {
    return (
      <div className={`hr-big${overTarget ? ' is-over' : ''}`}>
        <button type="button" className="btn hr-big-close" onClick={() => setBig(false)}>
          Close
        </button>
        <div className="hr-big-value">{bpm ?? '–'}</div>
        <div className="hr-big-zone">{zoneText}</div>
        {alertArmed && <div className="hint">{overTarget ? `Over ${alertBpm} bpm` : `Alert over ${alertBpm} bpm`}</div>}
        <ZoneBar zone={zone} />
        <HrChart session={session} />
      </div>
    );
  }

  return (
    <div className="hr-panel">
      <div className="hr-now">
        <span className={`hr-value${overTarget ? ' is-over' : ''}`}>{bpm ?? '–'}</span>
        <span className="aside">bpm</span>
        <span className="aside hr-zone">{zoneText}</span>
      </div>
      <ZoneBar zone={zone} />
      <HrChart session={session} />
      <div className="hr-settings">
        <BpmField label="Max" value={heart.maxHr} onChange={heart.setMaxHr} />
        <BpmField label="Alert over" value={alertBpm} onChange={heart.setAlertBpm} />
        <button type="button" className="chip" aria-pressed={alertArmed} onClick={heart.toggleAlert}>
          {alertArmed ? 'Alert on' : 'Alert off'}
        </button>
      </div>
      <div className="hr-settings">
        <button type="button" className="btn" onClick={() => setBig(true)}>
          Full screen
        </button>
        <button type="button" className="btn" title={heart.deviceName ?? undefined} onClick={heart.disconnect}>
          Disconnect
        </button>
      </div>
    </div>
  );
}
