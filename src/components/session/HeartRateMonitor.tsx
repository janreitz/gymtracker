import * as React from 'react';
import { Uuid } from '../../types';
import { useAddHeartRateSamples } from '../../api/hooks';
import { useHeartRateMonitor, HeartRateReading } from '../../bluetooth/useHeartRateMonitor';

// Buffers BLE readings locally and flushes them to the backend in batches
// rather than posting on every notification (a HRM notifies roughly once
// per second) - keeps this from hammering the API during a long session.
const FLUSH_INTERVAL_MS = 10_000;

export function HeartRateMonitor({ session_id }: { session_id: Uuid }) {
  const addSamples = useAddHeartRateSamples(session_id);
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

  React.useEffect(() => {
    if (!connected) return;
    const interval = setInterval(flush, FLUSH_INTERVAL_MS);
    return () => {
      clearInterval(interval);
      flush();
    };
  }, [connected, flush]);

  if (!isSupported) return null;

  return (
    <div className="panel hr-panel">
      {connected ? (
        <div className="hr-row">
          <span className="hr-bpm">
            {bpm !== null ? bpm : '--'}
            <small> bpm</small>
          </span>
          <span className="hr-device">{deviceName}</span>
          <button type="button" className="icon-btn" title="Disconnect" onClick={disconnect}>
            ✕
          </button>
        </div>
      ) : (
        <button type="button" className="btn-block hr-connect-btn" onClick={connect}>
          Connect heart rate monitor
        </button>
      )}
      {error && <p className="hr-error">{error}</p>}
    </div>
  );
}
