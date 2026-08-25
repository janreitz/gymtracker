import * as React from 'react';
import { Uuid } from '../../types';
import { useAddHeartRateSamples } from '../../api/hooks';
import { useHeartRateMonitor, HeartRateReading } from '../../bluetooth/useHeartRateMonitor';

// Buffers BLE readings locally and flushes them to the backend in batches
// rather than posting on every notification (a HRM notifies roughly once
// per second) - keeps this from hammering the API during a long session.
const FLUSH_INTERVAL_MS = 10_000;

// How many recent readings the sparkline plots - independent of the flush
// batch above, this is purely local display state.
const SPARKLINE_WINDOW = 40;

export function HeartRateMonitor({ session_id }: { session_id: Uuid }) {
  const addSamples = useAddHeartRateSamples(session_id);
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
        {error && <p className="hr-error">{error}</p>}
      </div>
    );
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
