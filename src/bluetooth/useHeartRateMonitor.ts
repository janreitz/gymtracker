import * as React from 'react';

// Connects to a standard BLE Heart Rate Monitor (GATT "heart_rate" service,
// "heart_rate_measurement" characteristic - org.bluetooth.characteristic.heart_rate_measurement)
// and streams bpm readings. Deliberately hand-rolled against the raw Web
// Bluetooth API rather than a wrapper library - the parsing this needs is
// a few bytes of a well-documented, stable spec.

export interface HeartRateReading {
  bpm: number;
  recorded_at: string;
}

// Flags byte layout: bit 0 selects UINT8 (0) vs UINT16 (1) for the bpm
// value that immediately follows. Energy-expended and RR-interval fields
// (bits 3/4) may follow after that, but this app only needs bpm.
function parseHeartRateMeasurement(value: DataView): number {
  const flags = value.getUint8(0);
  const is16Bit = (flags & 0x1) !== 0;
  return is16Bit ? value.getUint16(1, true) : value.getUint8(1);
}

export function useHeartRateMonitor(onReading: (reading: HeartRateReading) => void) {
  const [connected, setConnected] = React.useState(false);
  const [deviceName, setDeviceName] = React.useState<string | null>(null);
  const [bpm, setBpm] = React.useState<number | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const deviceRef = React.useRef<BluetoothDevice | null>(null);
  const characteristicRef = React.useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const onReadingRef = React.useRef(onReading);
  onReadingRef.current = onReading;

  const isSupported = typeof navigator !== 'undefined' && !!navigator.bluetooth;

  const handleNotification = React.useCallback((event: Event) => {
    const characteristic = event.target as BluetoothRemoteGATTCharacteristic;
    if (!characteristic.value) return;
    const reading = parseHeartRateMeasurement(characteristic.value);
    setBpm(reading);
    onReadingRef.current({ bpm: reading, recorded_at: new Date().toISOString() });
  }, []);

  const handleGattDisconnected = React.useCallback(() => {
    setConnected(false);
    setBpm(null);
  }, []);

  const disconnect = React.useCallback(() => {
    characteristicRef.current?.removeEventListener('characteristicvaluechanged', handleNotification);
    deviceRef.current?.removeEventListener('gattserverdisconnected', handleGattDisconnected);
    deviceRef.current?.gatt?.disconnect();
    deviceRef.current = null;
    characteristicRef.current = null;
    setConnected(false);
    setBpm(null);
  }, [handleNotification, handleGattDisconnected]);

  const connect = React.useCallback(async () => {
    if (!navigator.bluetooth) {
      setError('Web Bluetooth is not supported in this browser.');
      return;
    }
    setError(null);
    try {
      const device = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
      if (!device.gatt) throw new Error('Device does not expose a GATT server.');

      deviceRef.current = device;
      setDeviceName(device.name ?? 'Heart rate monitor');
      device.addEventListener('gattserverdisconnected', handleGattDisconnected);

      const server = await device.gatt.connect();
      const service = await server.getPrimaryService('heart_rate');
      const characteristic = await service.getCharacteristic('heart_rate_measurement');
      characteristicRef.current = characteristic;
      characteristic.addEventListener('characteristicvaluechanged', handleNotification);
      await characteristic.startNotifications();

      setConnected(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to connect to heart rate monitor.');
      disconnect();
    }
  }, [handleNotification, handleGattDisconnected, disconnect]);

  React.useEffect(() => disconnect, [disconnect]);

  return { isSupported, connected, connect, disconnect, deviceName, bpm, error };
}
