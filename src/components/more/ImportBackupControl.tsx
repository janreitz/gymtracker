import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api';
import { queryKeys } from '../../api/hooks';
import { Uuid } from '../../types';

// In-app replacement for scripts/import-legacy-backup.mjs, so importing a
// pre-Postgres export doesn't require anyone to touch a shell (see DESIGN.md
// "Data migration"). Same source format, same semantics, same caveats -
// this is a straight port of that script's request sequence onto the
// already-authenticated apiClient (no email/password prompt needed here,
// the browser's already logged in as whoever's account this imports into).
//
// NOT safe to run twice by default: exercises are skipped if one with the
// same name already exists in this account, but templates and sessions are
// always created fresh, so a second run duplicates every session and
// template. The overwrite option sidesteps that by deleting everything the
// account owns first (see wipeExistingData) - an explicit, opt-in "replace"
// rather than the default "merge into whatever's already there".
//
// Known limitation carried over from the script: no
// /session-templates/:id/exercises route yet, so templates import as
// name-only shells - their planned exercises/sets are dropped (reported at
// the end, not silently).

interface LegacyExercise {
  aliases?: string[];
  notes?: string;
  tags?: string[];
}

interface LegacySet {
  loggedAt?: string;
  weight_kg?: number;
  weightDisplayUnit?: string;
  reps?: number;
  duration_seconds?: number;
  durationDisplayUnit?: string;
  notes?: string;
}

interface LegacyLoggedExercise {
  name: string;
  sets?: LegacySet[];
}

interface LegacyTemplate {
  name: string;
  exercises?: LegacyLoggedExercise[];
}

interface LegacySession {
  template?: string | null;
  startedAt: string;
  lastEditedAt?: string;
  exercises?: LegacyLoggedExercise[];
}

interface LegacyBackup {
  mainDocument?: { displayName?: string; exerciseLibrary?: Record<string, LegacyExercise> };
  sessionTemplates?: Record<string, LegacyTemplate>;
  completedSessions?: Record<string, LegacySession>;
}

type Stage =
  | { type: 'idle' }
  | { type: 'confirm'; backup: LegacyBackup; fileName: string; overwrite: boolean }
  | { type: 'importing'; log: string[] }
  | { type: 'done'; log: string[] }
  | { type: 'error'; message: string };

// Deletes everything the current user owns - sessions and templates first
// (each cascades away its own logged_exercises/logged_sets on the backend),
// then exercises (which would otherwise still be FK-referenced by any of
// those). Only what's owned: listSessions()/listSessionTemplates() also
// return resources shared with this account as a collaborator, and the
// backend's DELETE endpoints require owner access anyway - filtering here
// just avoids generating failed requests for those. Exercises have no
// sharing concept at all (see restClient.ts), so every one returned is
// owned already.
async function wipeExistingData(log: (line: string) => void): Promise<void> {
  const me = await apiClient.me();
  if (!me) throw new Error('Not logged in');

  log('Clearing existing data...');
  const [sessions, templates, exercises] = await Promise.all([
    apiClient.listSessions(),
    apiClient.listSessionTemplates(),
    apiClient.listExercises(),
  ]);

  const ownedSessions = sessions.filter((s) => s.owner_id === me.id);
  for (const s of ownedSessions) await apiClient.deleteSession(s.id);
  log(`  ${ownedSessions.length} existing sessions deleted.`);

  const ownedTemplates = templates.filter((t) => t.owner_id === me.id);
  for (const t of ownedTemplates) await apiClient.deleteSessionTemplate(t.id);
  log(`  ${ownedTemplates.length} existing templates deleted.`);

  for (const ex of exercises) await apiClient.deleteExercise(ex.id);
  log(`  ${exercises.length} existing exercises deleted.`);
}

async function runImport(backup: LegacyBackup, log: (line: string) => void): Promise<void> {
  const exerciseLibrary = backup.mainDocument?.exerciseLibrary ?? {};
  const templates = backup.sessionTemplates ?? {};
  const sessions = backup.completedSessions ?? {};
  const sessionCount = Object.keys(sessions).length;

  // --- exercises: idempotent, skip ones that already exist by name ---
  log('Importing exercise library...');
  const existing = await apiClient.listExercises();
  const exerciseIdByName = new Map(existing.map((e) => [e.name, e.id] as const));
  let createdExerciseCount = 0;
  for (const [name, ex] of Object.entries(exerciseLibrary)) {
    if (exerciseIdByName.has(name)) continue;
    const created = await apiClient.createExercise({
      name,
      aliases: ex.aliases ?? [],
      notes: ex.notes ?? '',
      tags: ex.tags ?? [],
    });
    exerciseIdByName.set(name, created.id);
    createdExerciseCount++;
  }
  log(`  ${exerciseIdByName.size} exercises available (${createdExerciseCount} created, rest already existed).`);

  // --- templates: name only, backend has no route for template exercises yet ---
  log('Importing session templates...');
  const templateIdByOldKey = new Map<string, Uuid>();
  let skippedTemplateExercises = 0;
  for (const [oldKey, tpl] of Object.entries(templates)) {
    const created = await apiClient.createSessionTemplate({ name: tpl.name });
    templateIdByOldKey.set(oldKey, created.id);
    skippedTemplateExercises += (tpl.exercises ?? []).length;
  }
  log(`  ${Object.keys(templates).length} templates created (${skippedTemplateExercises} planned exercises across them dropped - no backend route for template exercises yet).`);

  // --- sessions ---
  log(`Importing ${sessionCount} sessions...`);
  let i = 0;
  let setCount = 0;
  let emptySetCount = 0;
  const unknownExercises = new Set<string>();
  for (const session of Object.values(sessions)) {
    i++;
    const template_id = session.template ? templateIdByOldKey.get(session.template) ?? null : null;
    const created = await apiClient.createSession({ template_id, kind: 'strength' });
    await apiClient.updateSession(created.id, { started_at: session.startedAt });

    const parent = { type: 'session' as const, id: created.id };
    // Sets never ticked off in v1 have no loggedAt; without a fallback the
    // backend would stamp them with the time of the import.
    let latestLoggedAt: string | null = null;
    for (const ex of session.exercises ?? []) {
      for (const set of ex.sets ?? []) {
        if (set.loggedAt && (!latestLoggedAt || set.loggedAt > latestLoggedAt)) latestLoggedAt = set.loggedAt;
      }
    }
    const endedAt = latestLoggedAt ?? session.lastEditedAt ?? session.startedAt;

    for (const ex of session.exercises ?? []) {
      const exercise_id = exerciseIdByName.get(ex.name);
      if (!exercise_id) {
        unknownExercises.add(ex.name);
        continue;
      }
      const loggedEx = await apiClient.addLoggedExercise(parent, exercise_id);
      for (const set of ex.sets ?? []) {
        if (!set.weight_kg && !set.reps && !set.duration_seconds && !set.notes) {
          emptySetCount++;
          continue;
        }
        await apiClient.addSet(parent, loggedEx.id, {
          logged_at: set.loggedAt ?? endedAt,
          weight_kg: set.weight_kg,
          weight_display_unit: set.weightDisplayUnit,
          reps: set.reps,
          // v1 stored fractional seconds; the backend only takes integers.
          duration_seconds: set.duration_seconds == null ? undefined : Math.round(set.duration_seconds),
          duration_display_unit: set.durationDisplayUnit,
          notes: set.notes,
        });
        setCount++;
      }
    }

    // complete() always stamps completed_at = now() itself, so the backdate
    // has to be a follow-up patch, not part of the same call.
    await apiClient.completeSession(created.id);
    await apiClient.updateSession(created.id, { completed_at: endedAt });

    if (i === sessionCount || i % 5 === 0) {
      log(`  ${i}/${sessionCount} sessions imported (${setCount} sets so far)`);
    }
  }

  if (unknownExercises.size > 0) {
    log(`  Skipped sets for ${unknownExercises.size} unrecognized exercise name(s): ${[...unknownExercises].join(', ')}`);
  }
  if (emptySetCount > 0) log(`  Skipped ${emptySetCount} empty sets.`);
  log('Done.');
}

export function ImportBackupControl() {
  const [stage, setStage] = React.useState<Stage>({ type: 'idle' });
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const backup: LegacyBackup = JSON.parse(await file.text());
      setStage({ type: 'confirm', backup, fileName: file.name, overwrite: false });
    } catch {
      setStage({ type: 'error', message: `"${file.name}" isn't valid JSON.` });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleConfirm = async () => {
    if (stage.type !== 'confirm') return;
    const { backup, overwrite } = stage;
    const log: string[] = [];
    setStage({ type: 'importing', log });
    const appendLog = (line: string) => {
      log.push(line);
      setStage({ type: 'importing', log: [...log] });
    };
    try {
      if (overwrite) await wipeExistingData(appendLog);
      await runImport(backup, appendLog);
      queryClient.invalidateQueries({ queryKey: queryKeys.exercises });
      queryClient.invalidateQueries({ queryKey: queryKeys.sessionTemplates });
      queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
      setStage({ type: 'done', log: [...log] });
    } catch (err) {
      setStage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="container">
      <h3 className="container-header">Import backup</h3>

      {stage.type === 'idle' && (
        <>
          <p className="user-info-text">Import a gymtracker v1 export (the JSON file downloaded from the old app).</p>
          <input ref={fileInputRef} type="file" accept="application/json" onChange={handleFileChange} />
        </>
      )}

      {stage.type === 'confirm' && (
        <>
          <p className="user-info-text">
            "{stage.fileName}"
            {stage.backup.mainDocument?.displayName ? ` (from "${stage.backup.mainDocument.displayName}")` : ''}:{' '}
            {Object.keys(stage.backup.mainDocument?.exerciseLibrary ?? {}).length} exercises,{' '}
            {Object.keys(stage.backup.sessionTemplates ?? {}).length} templates,{' '}
            {Object.keys(stage.backup.completedSessions ?? {}).length} completed sessions.
          </p>
          <p className="import-note">
            {stage.overwrite
              ? 'This creates everything above in your account.'
              : 'This creates everything above in your account. Re-running duplicates templates and sessions (exercises are skipped if already present by name).'}
          </p>

          <label className="import-overwrite-toggle">
            <input
              type="checkbox"
              checked={stage.overwrite}
              onChange={(e) => setStage({ ...stage, overwrite: e.target.checked })}
            />
            Delete my existing sessions, templates, and exercises first
          </label>
          {stage.overwrite && (
            <p className="import-error">This permanently deletes all of your current sessions, templates, and exercises before importing. It can't be undone.</p>
          )}

          <div className="compact-button-row">
            <button className={stage.overwrite ? 'close-btn' : 'ok-btn'} onClick={handleConfirm}>
              {stage.overwrite ? 'Delete existing data & import' : 'Import'}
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
