// Hand-rolled TCX (Training Center XML) parser - just enough of the schema
// to pull out what a cardio session needs: sport, start/end time, total
// duration/distance, and the trackpoint stream (time + position + altitude
// + heart rate). TCX is what Garmin Connect (and most other platforms)
// export activities as regardless of the recording device, and it's plain
// XML - the browser's own DOMParser is all this needs, no library.
//
// Deliberately uses getElementsByTagName/manual child-walking rather than
// querySelector with CSS combinators: real-world exports declare a default
// XML namespace (no prefix) on the root element, under which
// getElementsByTagName's qualified-name matching "just works", but CSS
// selector matching against namespaced XML is a common source of subtle
// cross-browser inconsistency. directChild() below only exists for the one
// place a direct-child distinction actually matters (a Lap's own
// TotalTimeSeconds/DistanceMeters, not a descendant Trackpoint's).

export interface ParsedTrackpoint {
  time: string; // ISO 8601, straight from the file
  latitude?: number;
  longitude?: number;
  elevation_meters?: number;
  bpm?: number;
}

export interface ParsedActivity {
  sport: string;
  started_at: string;
  completed_at: string;
  duration_seconds?: number;
  distance_meters?: number;
  trackpoints: ParsedTrackpoint[];
  // >1 means the file had more than one <Activity> and only the first was
  // used - surfaced so the importer can warn rather than silently drop data.
  activityCount: number;
}

function directChild(parent: Element, tagName: string): Element | null {
  // childNodes + nodeType, not .children - .children (element-only view) is
  // solid in real browsers but not guaranteed on every XML DOM
  // implementation this might run against; childNodes/ELEMENT_NODE is
  // DOM Core level 1, safe everywhere.
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as Element;
    if (el.tagName === tagName || el.tagName.endsWith(`:${tagName}`)) return el;
  }
  return null;
}

function firstDescendantText(parent: Element, tagName: string): string | undefined {
  const el = parent.getElementsByTagName(tagName)[0];
  return el?.textContent?.trim() || undefined;
}

function parseFloatOrUndefined(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const n = parseFloat(text);
  return Number.isFinite(n) ? n : undefined;
}

export function parseTcx(xmlText: string): ParsedActivity {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error("Couldn't parse this file as XML - is it a valid TCX export?");
  }

  const activities = Array.from(doc.getElementsByTagName('Activity'));
  if (activities.length === 0) {
    throw new Error('No <Activity> found in this file - is it a TCX export?');
  }
  const activity = activities[0];
  const sport = activity.getAttribute('Sport') || 'Other';

  const laps = Array.from(activity.getElementsByTagName('Lap'));
  if (laps.length === 0) {
    throw new Error('No <Lap> found in this activity - nothing to import.');
  }

  let durationSeconds: number | undefined;
  let distanceMeters: number | undefined;
  const trackpoints: ParsedTrackpoint[] = [];

  for (const lap of laps) {
    const lapDuration = parseFloatOrUndefined(directChild(lap, 'TotalTimeSeconds')?.textContent?.trim());
    if (lapDuration !== undefined) durationSeconds = (durationSeconds ?? 0) + lapDuration;

    const lapDistance = parseFloatOrUndefined(directChild(lap, 'DistanceMeters')?.textContent?.trim());
    if (lapDistance !== undefined) distanceMeters = (distanceMeters ?? 0) + lapDistance;

    for (const tp of Array.from(lap.getElementsByTagName('Trackpoint'))) {
      const time = firstDescendantText(tp, 'Time');
      if (!time) continue; // can't place this point on the timeline - skip it

      const positionEl = tp.getElementsByTagName('Position')[0];
      const latitude = positionEl ? parseFloatOrUndefined(firstDescendantText(positionEl, 'LatitudeDegrees')) : undefined;
      const longitude = positionEl ? parseFloatOrUndefined(firstDescendantText(positionEl, 'LongitudeDegrees')) : undefined;

      trackpoints.push({
        time,
        latitude,
        longitude,
        elevation_meters: parseFloatOrUndefined(firstDescendantText(tp, 'AltitudeMeters')),
        bpm: parseFloatOrUndefined(firstDescendantText(tp, 'HeartRateBpm')),
      });
    }
  }

  if (trackpoints.length === 0) {
    throw new Error('No trackpoints with a timestamp were found in this activity.');
  }

  return {
    sport,
    started_at: trackpoints[0].time,
    completed_at: trackpoints[trackpoints.length - 1].time,
    duration_seconds: durationSeconds,
    distance_meters: distanceMeters,
    trackpoints,
    activityCount: activities.length,
  };
}
