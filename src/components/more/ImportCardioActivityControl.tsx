import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api';
import { queryKeys } from '../../api/hooks';
import { getOrCreateExerciseId } from '../exercise-library/exerciseHelpers';
import { parseTcx, ParsedActivity } from '../../tcx/parseTcx';
import { formatDuration, convertMetersToDisplayUnit } from '../../format';

// Recording heart rate live during a run needs the phone to stay awake and
// foregrounded the whole time (see useWakeLock.ts) - fine for a strength
// session on a rack, a dealbreaker with a phone in a running shorts pocket.
// This is the answer to that: record with a real watch instead (which has
// no such restriction - see the "going native isn't an option" discussion)
// and import the resulting TCX file afterward. TCX rather than Garmin's
// native FIT because it's plain XML - Garmin Connect, Strava, and most
// platforms can all export it regardless of which device did the
// recording, so this isn't locked to one watch brand.
//
// Imports the full trackpoint stream (heart_rate_samples, gps_points), not
// just the lap summary - completeSession's own avg/max HR rollup then just
// works against real data, and the GPS points are stored ready for the
// route/map view this doesn't build yet (see cardio_sessions.gps_enabled,
// set automatically by POST .../gps-points).

const CHUNK_SIZE = 500;

async function inChunks<T>(items: T[], fn: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    await fn(items.slice(i, i + CHUNK_SIZE));
  }
}

type Stage =
  | { type: 'idle' }
  | { type: 'confirm'; activity: ParsedActivity; fileName: string }
  | { type: 'importing'; log: string[] }
  | { type: 'done'; log: string[] }
  | { type: 'error'; message: string };

async function runImport(activity: ParsedActivity, log: (line: string) => void): Promise<void> {
  const hrSamples = activity.trackpoints.filter((tp) => tp.bpm !== undefined);
  const gpsPoints = activity.trackpoints.filter((tp) => tp.latitude !== undefined && tp.longitude !== undefined);

  log(`Creating a cardio session for "${activity.sport}"...`);
  const exercises = await apiClient.listExercises();
  const exercise_id = await getOrCreateExerciseId(activity.sport, exercises, (input) => apiClient.createExercise(input));
  if (!exercise_id) throw new Error('Could not resolve an exercise for this activity.');

  const session = await apiClient.createSession({ kind: 'cardio' });
  await apiClient.updateSession(session.id, { started_at: activity.started_at });

  const parent = { type: 'session' as const, id: session.id };
  const loggedExercise = await apiClient.addLoggedExercise(parent, exercise_id);
  await apiClient.addSet(parent, loggedExercise.id, {
    logged_at: activity.completed_at,
    // TCX lap times are fractional; the backend only takes whole seconds.
    duration_seconds: activity.duration_seconds === undefined ? undefined : Math.round(activity.duration_seconds),
    duration_display_unit: activity.duration_seconds !== undefined ? 'm' : undefined,
    distance_meters: activity.distance_meters,
    distance_display_unit: activity.distance_meters !== undefined ? 'km' : undefined,
  });

  if (hrSamples.length > 0) {
    log(`Importing ${hrSamples.length} heart rate samples...`);
    await inChunks(hrSamples, (chunk) =>
      apiClient.addHeartRateSamples(
        session.id,
        chunk.map((tp) => ({ recorded_at: tp.time, bpm: Math.round(tp.bpm as number) }))
      )
    );
  } else {
    log('No heart rate data in this file.');
  }

  if (gpsPoints.length > 0) {
    log(`Importing ${gpsPoints.length} GPS points...`);
    await inChunks(gpsPoints, (chunk) =>
      apiClient.addGpsPoints(
        session.id,
        chunk.map((tp) => ({
          recorded_at: tp.time,
          latitude: tp.latitude as number,
          longitude: tp.longitude as number,
          elevation_meters: tp.elevation_meters,
        }))
      )
    );
  } else {
    log('No GPS data in this file.');
  }

  // complete() always stamps completed_at = now() and computes avg/max HR
  // from whatever heart_rate_samples exist at that moment - both the
  // backdate and the samples above have to land before this call.
  await apiClient.completeSession(session.id);
  await apiClient.updateSession(session.id, { completed_at: activity.completed_at });

  log('Done.');
}

export function ImportCardioActivityControl() {
  const [stage, setStage] = React.useState<Stage>({ type: 'idle' });
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const activity = parseTcx(await file.text());
      setStage({ type: 'confirm', activity, fileName: file.name });
    } catch (err) {
      setStage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirm = async () => {
    if (stage.type !== 'confirm') return;
    const log: string[] = [];
    setStage({ type: 'importing', log });
    try {
      await runImport(stage.activity, (line) => {
        log.push(line);
        setStage({ type: 'importing', log: [...log] });
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.exercises });
      queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
      setStage({ type: 'done', log: [...log] });
    } catch (err) {
      setStage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="container">
      <h3 className="container-header">Import cardio activity</h3>

      {stage.type === 'idle' && (
        <>
          <p className="user-info-text">Import a run (or ride, etc.) recorded on a watch - a TCX export from Garmin Connect, Strava, or similar.</p>
          <input ref={fileInputRef} type="file" accept=".tcx,application/xml,text/xml" onChange={handleFileChange} />
        </>
      )}

      {stage.type === 'confirm' && (
        <>
          <p className="user-info-text">
            "{stage.fileName}" - {stage.activity.sport}, {formatDuration(stage.activity.duration_seconds ?? 0)}
            {stage.activity.distance_meters !== undefined
              ? `, ${convertMetersToDisplayUnit(stage.activity.distance_meters, 'km').toFixed(2)}km`
              : ''}
            , {stage.activity.trackpoints.length} trackpoints (
            {stage.activity.trackpoints.filter((tp) => tp.bpm !== undefined).length} with heart rate,{' '}
            {stage.activity.trackpoints.filter((tp) => tp.latitude !== undefined).length} with position).
          </p>
          {stage.activity.activityCount > 1 && (
            <p className="import-note">This file has {stage.activity.activityCount} activities - only the first will be imported.</p>
          )}
          <div className="compact-button-row">
            <button className="ok-btn" onClick={handleConfirm}>
              Import
            </button>
            <button className="btn-subtle" onClick={() => setStage({ type: 'idle' })}>
              Cancel
            </button>
          </div>
        </>
      )}

      {(stage.type === 'importing' || stage.type === 'done') && (
        <>
          <pre className="import-log">{stage.log.join('\n')}</pre>
          {stage.type === 'done' && (
            <button className="btn-subtle" onClick={() => setStage({ type: 'idle' })}>
              Import another file
            </button>
          )}
        </>
      )}

      {stage.type === 'error' && (
        <>
          <p className="import-error">{stage.message}</p>
          <button className="btn-subtle" onClick={() => setStage({ type: 'idle' })}>
            Try again
          </button>
        </>
      )}
    </div>
  );
}
