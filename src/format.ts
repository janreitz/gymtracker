export function convertWeightToKg(value: number, unit: string): number {
  switch (unit) {
    case 'lb':
      return value / 2.20462;
    case 'kg':
    default:
      return value;
  }
}

export function convertKgToDisplayUnit(kg: number, unit: string): number {
  switch (unit) {
    case 'lb':
      return kg * 2.20462;
    case 'kg':
    default:
      return kg;
  }
}

export function convertSecondsToDisplayUnit(seconds: number, unit: string): number {
  switch (unit) {
    case 'h':
      return seconds / 3600;
    case 'm':
      return seconds / 60;
    case 's':
    default:
      return seconds;
  }
}

export function convertDistanceToMeters(value: number, unit: string): number {
  switch (unit) {
    case 'km':
      return value * 1000;
    case 'mi':
      return value * 1609.344;
    case 'm':
    default:
      return value;
  }
}

export function convertMetersToDisplayUnit(meters: number, unit: string): number {
  switch (unit) {
    case 'km':
      return meters / 1000;
    case 'mi':
      return meters / 1609.344;
    case 'm':
    default:
      return meters;
  }
}

export function formatDuration(totalSeconds: number, preferredUnit?: string): string {
  if (preferredUnit && ['s', 'm', 'h'].includes(preferredUnit)) {
    const displayDuration = convertSecondsToDisplayUnit(totalSeconds, preferredUnit);
    if (displayDuration < 1) {
      return `${displayDuration.toFixed(1)}${preferredUnit}`;
    }
  }

  const date = new Date(totalSeconds * 1000);
  if (totalSeconds >= 3600) {
    return date.toISOString().slice(11, 19); // HH:MM:SS
  }
  return date.toISOString().slice(14, 19); // MM:SS
}

// "5h", "5d", "3w", "4m", "2y" - as short as it gets, for the end of a row.
export function age(iso: string, now = Date.now()): string {
  const hours = Math.floor((now - Date.parse(iso)) / 3_600_000);
  if (hours < 1) return '<1h';
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  if (days < 56) return `${Math.floor(days / 7)}w`;
  if (days < 730) return `${Math.floor(days / 30.44)}m`;
  return `${Math.floor(days / 365.25)}y`;
}

// 0:45, 5:00, 1:12:30
export function formatClock(seconds: number): string {
  const s = Math.round(seconds);
  const pad = (n: number) => String(n).padStart(2, '0');
  return s < 3600 ? `${Math.floor(s / 60)}:${pad(s % 60)}` : `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

export function formatNumber(n: number): string {
  return String(Math.round(n * 100) / 100);
}

// "23 min", "1 h 5 min", and days for a workout that was never finished
export function formatMinutes(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  if (minutes >= 2880) return `${Math.floor(minutes / 1440)} days`;
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}
