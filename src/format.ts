import { ExerciseSet } from './types';

export function convertWeightToKg(value: number, unit: string): number {
  switch (unit) {
    case 'lb':
      return value / 2.20462;
    case 'kg':
    default:
      return value;
  }
}

// Whole seconds only: the backend stores duration_seconds as an integer and
// rejects fractions (6.33 min would otherwise be 379.8).
export function convertDurationToSeconds(value: number, unit: string): number {
  switch (unit) {
    case 'h':
      return Math.round(value * 3600);
    case 'm':
      return Math.round(value * 60);
    case 's':
    default:
      return Math.round(value);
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

export function formatExerciseSet(set: ExerciseSet): string {
  const parts: string[] = [];

  if (set.weight_kg && set.weight_display_unit) {
    const displayWeight = convertKgToDisplayUnit(set.weight_kg, set.weight_display_unit);
    parts.push(`${displayWeight.toFixed(1)}${set.weight_display_unit}`);
  }

  if (set.reps) {
    parts.push(`${set.reps} reps`);
  }

  if (set.duration_seconds) {
    parts.push(formatDuration(set.duration_seconds, set.duration_display_unit));
  }

  if (set.distance_meters && set.distance_display_unit) {
    const displayDistance = convertMetersToDisplayUnit(set.distance_meters, set.distance_display_unit);
    parts.push(`${displayDistance.toFixed(2)}${set.distance_display_unit}`);
  }

  return parts.join(' × ');
}

export function formatPlannedSet(set: ExerciseSet): string {
  const parts: string[] = [];

  if (set.weight_kg !== undefined) {
    parts.push(`${set.weight_kg}kg`);
  }
  if (set.reps !== undefined) {
    parts.push(`${set.reps} reps`);
  }
  if (set.duration_seconds !== undefined) {
    const minutes = Math.floor(set.duration_seconds / 60);
    const seconds = set.duration_seconds % 60;
    if (minutes > 0) {
      parts.push(`${minutes}m${seconds > 0 ? ` ${seconds}s` : ''}`);
    } else {
      parts.push(`${seconds}s`);
    }
  }
  if (set.distance_meters !== undefined) {
    const unit = set.distance_display_unit || 'm';
    parts.push(`${convertMetersToDisplayUnit(set.distance_meters, unit).toFixed(2)}${unit}`);
  }
  return parts.length > 0 ? parts.join(' × ') : 'No target specified';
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

export function formatTimeAgo(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSeconds = Math.floor(diffMs / 1000);
  const diffMinutes = Math.floor(diffSeconds / 60);
  const diffHours = Math.floor(diffMinutes / 60);
  const diffDays = Math.floor(diffHours / 24);
  const diffWeeks = Math.floor(diffDays / 7);
  const diffMonths = Math.floor(diffDays / 30);

  if (diffSeconds < 60) return 'just now';
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  if (diffWeeks < 4) return `${diffWeeks}w ago`;
  if (diffMonths < 12) return `${diffMonths}mo ago`;

  const diffYears = Math.floor(diffMonths / 12);
  return `${diffYears}y ago`;
}
