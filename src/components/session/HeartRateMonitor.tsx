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

// The panel below used to only show for cardio sessions, with strength
// getting a compact single-row strip instead - but live cardio tracking
// never actually worked (a phone in a running shorts pocket locks, and a
// locked screen stops BLE notifications from being processed at all - see
// useWakeLock.ts) so cardio activities are now recorded on a watch and
// imported after the fact (ImportCardioActivityControl.tsx), never live.
// 'cardio' is still a real session kind, just never live - LiveView only
// renders this component for an in-progress session, and an imported
// activity is already complete by the time it exists, so this never
// actually runs for one in practice. Strength is the only live session
// kind left, so it gets the panel that used to be cardio-only.
export function HeartRateMonitor({
  session,
  pinned,
  onTogglePinned,
}: {
  session: WorkoutSession;
  pinned: boolean;
  onTogglePinned: () => void;
}) {
  const addSamples = useAddHeartRateSamples(session.id);
  const bufferRef = React.useRef<HeartRateReading[]>([]);

  const flush = React.useCallback(() => {
    if (bufferRef.current.length === 0) return;
    const batch = bufferRef.current;
    bufferRef.current = [];
    addSamples.mutate(batch);
  }, [addSamples]);

  const handleReading = React.useCallback((reading: HeartRateReading) => {
    bufferRef.current.push(reading);
  }, []);

  const { isSupported, connected, connect, disconnect, deviceName, bpm, error } = useHeartRateMonitor(handleReading);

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

  if (!isSupported) return null;

  if (!connected) {
    return (
      <div className="hr-panel">
        <button type="button" className="btn-block hr-connect-btn" onClick={connect}>
          Connect heart rate monitor
        </button>
        <p className="hr-panel-note">Keeps your screen on while connected, so readings don't stop when it would otherwise lock.</p>
        {error && <p className="hr-error">{error}</p>}
      </div>
    );
  }

  return (
    <ExpandedHrPanel
      session={session}
      bpm={bpm}
      deviceName={deviceName}
      onDisconnect={disconnect}
      pinned={pinned}
      onTogglePinned={onTogglePinned}
    />
  );
}

// 5-zone model as a fraction of max HR - the standard scheme (Z1 recovery
// through Z5 max), colored as a teal->amber->coral ramp so it reads as "low
// to high effort" using only the existing palette rather than inventing new
// hues just for this.
const HR_ZONES = [
  { zone: 1, label: 'Recovery', from: 0.5, color: 'var(--teal)' },
  { zone: 2, label: 'Easy', from: 0.6, color: 'color-mix(in srgb, var(--teal) 50%, var(--amber))' },
  { zone: 3, label: 'Aerobic', from: 0.7, color: 'var(--amber)' },
  { zone: 4, label: 'Threshold', from: 0.8, color: 'color-mix(in srgb, var(--amber) 50%, var(--coral))' },
  { zone: 5, label: 'Max', from: 0.9, color: 'var(--coral)' },
] as const;

function zoneForPct(pct: number) {
  for (let i = HR_ZONES.length - 1; i >= 0; i--) {
    if (pct >= HR_ZONES[i].from) return HR_ZONES[i];
  }
  return HR_ZONES[0];
}

function ExpandedHrPanel({
  session,
  bpm,
  deviceName,
  onDisconnect,
  pinned,
  onTogglePinned,
}: {
  session: WorkoutSession;
  bpm: number | null;
  deviceName: string | null;
  onDisconnect: () => void;
  pinned: boolean;
  onTogglePinned: () => void;
}) {
  const [maxHr, setMaxHr] = useMaxHeartRate();
  const [editingMaxHr, setEditingMaxHr] = React.useState(false);
  const [alertBpm, setAlertBpm, alertArmed, setAlertArmed] = useAlertSettings();
  const [editingAlertBpm, setEditingAlertBpm] = React.useState(false);
  const { unlock: unlockAlertSound, beep: playAlertBeep } = useAlertSound();
  // Full-viewport readout for when the phone's on the floor (deadlifts,
  // rack pulls) rather than in hand - same bpm/zone data, just big enough
  // to read standing over it.
  const [maximized, setMaximized] = React.useState(false);
  // Collapsed by default once a set's actually being edited - the chart/
  // zone bar/max row are the first thing worth giving back to the keyboard,
  // and there's no reason to guess this per session when the DOM already
  // knows: an editable field taking focus anywhere on the page is as good a
  // signal as any that a set editor just opened. Manual toggle (below)
  // always wins over this guess, in either direction.
  const [collapsed, setCollapsed] = React.useState(false);
  const manuallySet = React.useRef(false);
  const panelRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    // Only counts as "editing" outside this panel - the max-HR field below
    // is itself inside the collapsible region, so focusing it would
    // otherwise collapse the very input being edited out from under itself.
    const isEditable = (el: EventTarget | null) =>
      el instanceof HTMLElement &&
      (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') &&
      !panelRef.current?.contains(el);
    const onFocusIn = (e: FocusEvent) => {
      if (isEditable(e.target)) {
        manuallySet.current = false;
        setCollapsed(true);
      }
    };
    const onFocusOut = (e: FocusEvent) => {
      if (isEditable(e.target) && !manuallySet.current) setCollapsed(false);
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  const toggleCollapsed = () => {
    manuallySet.current = true;
    setCollapsed((prev) => !prev);
  };

  // The armed toggle's own click is a gesture, but "armed" is persisted -
  // reopening the app with it already on means that click never happens
  // again, so the AudioContext would never get created and every later
  // beep() would silently no-op forever. Unlocking on the first tap
  // anywhere (connect, pin, chart range button, whatever comes first)
  // covers that case without needing the user to re-toggle anything.
  React.useEffect(() => {
    const onFirstPointerDown = () => {
      unlockAlertSound();
      document.removeEventListener('pointerdown', onFirstPointerDown);
    };
    document.addEventListener('pointerdown', onFirstPointerDown);
    return () => document.removeEventListener('pointerdown', onFirstPointerDown);
  }, [unlockAlertSound]);

  const pctOfMax = bpm !== null ? bpm / maxHr : null;
  const zone = pctOfMax !== null ? zoneForPct(pctOfMax) : null;
  const overTarget = alertArmed && bpm !== null && bpm > alertBpm;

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
      playAlertBeep();
      lastBeepAtRef.current = now;
    }
    wasOverRef.current = true;
  }, [overTarget, bpm, playAlertBeep]);

  const toggleAlertArmed = () => {
    if (!alertArmed) unlockAlertSound();
    setAlertArmed(!alertArmed);
  };

  if (maximized) {
    return (
      <div
        className={`hr-maximized-overlay${overTarget ? ' hr-maximized-overlay--over' : ''}`}
        style={{ '--hr-bpm': bpm ?? 60, '--hr-zone-color': zone?.color ?? 'var(--coral)' } as React.CSSProperties}
        // Only a tap on empty background closes it - the chart below has
        // its own range buttons, which need their clicks to reach them
        // rather than bubbling up and dismissing the overlay.
        onClick={(e) => {
          if (e.target === e.currentTarget) setMaximized(false);
        }}
      >
        <button
          type="button"
          className="icon-btn hr-maximized-close"
          title="Exit full screen"
          onClick={(e) => {
            e.stopPropagation();
            setMaximized(false);
          }}
        >
          ✕
        </button>

        <div className="hr-maximized-top">
          <span className="hr-dot hr-maximized-dot" />
          <div className="hr-maximized-bpm" style={{ color: overTarget ? 'var(--danger)' : (zone?.color ?? 'var(--coral)') }}>
            {bpm !== null ? bpm : '--'}
            <small> bpm</small>
          </div>
          {zone && (
            <div className="hr-maximized-zone" style={{ color: zone.color }}>
              Zone {zone.zone} · {zone.label}
            </div>
          )}
          {alertArmed && (
            <div className="hr-maximized-alert-note">{overTarget ? `Over ${alertBpm} bpm target` : `Target ≤ ${alertBpm} bpm`}</div>
          )}
        </div>

        <div className="hr-maximized-chart">
          <HrChart session={session} />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={panelRef}
      className="hr-panel-live"
      style={{ '--hr-bpm': bpm ?? 60, '--hr-zone-color': zone?.color ?? 'var(--coral)' } as React.CSSProperties}
    >
      <div className="hr-panel-live-top">
        <span className="hr-dot" />
        <span className="hr-value" style={overTarget ? { color: 'var(--danger)' } : undefined}>
          {bpm !== null ? bpm : '--'}
          <small> bpm</small>
        </span>
        {zone && (
          <span className="hr-zone-label" style={{ color: zone.color }}>
            Zone {zone.zone} · {zone.label}
          </span>
        )}
        <button type="button" className="icon-btn hr-maximize-btn" title="Full screen readout" onClick={() => setMaximized(true)}>
          ⛶
        </button>
        <button
          type="button"
          className={`icon-btn hr-pin-btn${pinned ? ' is-active' : ''}`}
          title={pinned ? 'Unpin (let this section scroll away)' : 'Pin to top'}
          onClick={onTogglePinned}
        >
          📌
        </button>
        <button
          type="button"
          className="icon-btn hr-collapse-btn"
          title={collapsed ? 'Expand' : 'Collapse'}
          onClick={toggleCollapsed}
        >
          {collapsed ? '▸' : '▾'}
        </button>
        <button type="button" className="icon-btn hr-disconnect" title={`Disconnect${deviceName ? ` ${deviceName}` : ''}`} onClick={onDisconnect}>
          ✕
        </button>
      </div>

      {!collapsed && (
        <>
          <HrChart session={session} />

          <div className="hr-zone-bar">
            {HR_ZONES.map((z) => (
              <div
                key={z.zone}
                className={`hr-zone-segment${zone?.zone === z.zone ? ' hr-zone-segment--active' : ''}`}
                style={{ background: z.color }}
                title={`Zone ${z.zone} · ${z.label} (${Math.round(z.from * 100)}%+ of max)`}
              />
            ))}
          </div>

          <div className="hr-max-row">
            {editingMaxHr ? (
              <input
                type="number"
                className="hr-max-input"
                autoFocus
                defaultValue={maxHr}
                onBlur={(e) => {
                  const value = parseInt(e.target.value, 10);
                  if (Number.isFinite(value) && value > 0) setMaxHr(value);
                  setEditingMaxHr(false);
                }}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
            ) : (
              <button type="button" className="hr-max-btn" onClick={() => setEditingMaxHr(true)}>
                Max {maxHr} bpm{pctOfMax !== null ? ` · ${Math.round(pctOfMax * 100)}%` : ''}
              </button>
            )}

            <button
              type="button"
              className={`icon-btn hr-alert-arm-btn${alertArmed ? ' is-active' : ''}`}
              title={alertArmed ? 'Disarm target alert' : 'Arm target alert'}
              onClick={toggleAlertArmed}
            >
              {alertArmed ? '🔔' : '🔕'}
            </button>
            {editingAlertBpm ? (
              <input
                type="number"
                className="hr-max-input"
                autoFocus
                defaultValue={alertBpm}
                onBlur={(e) => {
                  const value = parseInt(e.target.value, 10);
                  if (Number.isFinite(value) && value > 0) setAlertBpm(value);
                  setEditingAlertBpm(false);
                }}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
            ) : (
              <button
                type="button"
                className={`hr-max-btn${overTarget ? ' hr-max-btn--over' : ''}`}
                onClick={() => setEditingAlertBpm(true)}
              >
                Alert over {alertBpm} bpm
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
