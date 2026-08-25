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
      <div className="panel hr-panel">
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

function HrSparkline({ values }: { values: number[] }) {
  if (values.length < 2) {
    return <span className="hr-wave-mini" />;
  }

  // Baseline pinned at 0 rather than the window's min - an auto-fit min-max
  // range makes small noise (88-91bpm) look as dramatic as a real swing.
  // Headroom above the peak keeps it off the top edge.
  const max = Math.max(...values) * 1.1;
  const width = 140;
  const height = 22;
  const step = width / (values.length - 1);
  const points = values.map((v, i) => `${(i * step).toFixed(1)},${(height - (v / max) * height).toFixed(1)}`).join(' ');

  return (
    <svg className="hr-wave-mini" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      <polyline fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" points={points} />
    </svg>
  );
}
