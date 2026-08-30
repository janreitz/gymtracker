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

// How many recent readings the sparkline plots - independent of the flush
// batch above, this is purely local display state.
const SPARKLINE_WINDOW = 40;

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

export function HeartRateMonitor({ session }: { session: WorkoutSession }) {
  const addSamples = useAddHeartRateSamples(session.id);
  const bufferRef = React.useRef<HeartRateReading[]>([]);
  const [recentBpm, setRecentBpm] = React.useState<number[]>([]);

  const flush = React.useCallback(() => {
    if (bufferRef.current.length === 0) return;
    const batch = bufferRef.current;
    bufferRef.current = [];
    addSamples.mutate(batch);
  }, [addSamples]);

  const handleReading = React.useCallback((reading: HeartRateReading) => {
    bufferRef.current.push(reading);
    setRecentBpm((prev) => [...prev.slice(-(SPARKLINE_WINDOW - 1)), reading.bpm]);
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

  React.useEffect(() => {
    if (!connected) setRecentBpm([]);
  }, [connected]);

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

  if (session.kind === 'cardio') {
    return <CardioHrPanel session={session} bpm={bpm} deviceName={deviceName} onDisconnect={disconnect} />;
  }

  return (
    <div className="hr-strip" style={{ '--hr-bpm': bpm ?? 60 } as React.CSSProperties}>
      <span className="hr-dot" />
      <span className="hr-value">
        {bpm !== null ? bpm : '--'}
        <small> bpm</small>
      </span>
      <HrSparkline values={recentBpm} />
      <button type="button" className="icon-btn hr-disconnect" title={`Disconnect${deviceName ? ` ${deviceName}` : ''}`} onClick={disconnect}>
        ✕
      </button>
    </div>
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

function CardioHrPanel({
  session,
  bpm,
  deviceName,
  onDisconnect,
}: {
  session: WorkoutSession;
  bpm: number | null;
  deviceName: string | null;
  onDisconnect: () => void;
}) {
  const [maxHr, setMaxHr] = useMaxHeartRate();
  const [editingMaxHr, setEditingMaxHr] = React.useState(false);

  const pctOfMax = bpm !== null ? bpm / maxHr : null;
  const zone = pctOfMax !== null ? zoneForPct(pctOfMax) : null;

  return (
    <div className="hr-panel-cardio" style={{ '--hr-bpm': bpm ?? 60, '--hr-zone-color': zone?.color ?? 'var(--coral)' } as React.CSSProperties}>
      <div className="hr-panel-cardio-top">
        <span className="hr-dot hr-dot--lg" />
        <span className="hr-value hr-value--lg">
          {bpm !== null ? bpm : '--'}
          <small> bpm</small>
        </span>
        {zone && (
          <span className="hr-zone-label" style={{ color: zone.color }}>
            Zone {zone.zone} · {zone.label}
          </span>
        )}
        <button type="button" className="icon-btn hr-disconnect" title={`Disconnect${deviceName ? ` ${deviceName}` : ''}`} onClick={onDisconnect}>
          ✕
        </button>
      </div>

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
      </div>
    </div>
  );
}

// Compact, live-only, no time axis - just "is it moving" for the
// single-row strength strip. HrChart (below the fold in the cardio panel)
// is the real trend view; this one intentionally stays tiny since a
// strength session's HR strip shares a row with the exercise log, not a
// dedicated panel.
const SPARKLINE_WIDTH = 140;
const SPARKLINE_HEIGHT = 40;
const GRID_LINES = [0.25, 0.5, 0.75];

function HrSparkline({ values }: { values: number[] }) {
  // Baseline pinned at 0 rather than the window's min - an auto-fit min-max
  // range makes small noise (88-91bpm) look as dramatic as a real swing.
  // Headroom above the peak keeps it off the top edge.
  const max = values.length > 0 ? Math.max(...values) * 1.1 : 1;
  const step = SPARKLINE_WIDTH / Math.max(values.length - 1, 1);
  const points = values
    .map((v, i) => `${(i * step).toFixed(1)},${(SPARKLINE_HEIGHT - (v / max) * SPARKLINE_HEIGHT).toFixed(1)}`)
    .join(' ');

  return (
    <svg className="hr-wave-mini" viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`} preserveAspectRatio="none">
      {GRID_LINES.map((f) => (
        <line key={f} x1="0" y1={SPARKLINE_HEIGHT * f} x2={SPARKLINE_WIDTH} y2={SPARKLINE_HEIGHT * f} stroke="var(--line)" strokeWidth="1" />
      ))}
      {values.length >= 2 && (
        <polyline fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" points={points} />
      )}
    </svg>
  );
}
