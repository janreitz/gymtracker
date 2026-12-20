#!/usr/bin/env node
// One-off importer from the pre-Postgres Automerge/JSON export format
// (mainDocument + completedSessions + sessionTemplates - see DESIGN.md
// "Data migration") into the real backend, over its HTTP API.
//
// Usage:
//   node scripts/import-legacy-backup.mjs <path-to-backup.json> [--api http://localhost:3000]
//
// You'll be prompted for the email/password to log in as - that's the
// account everything gets imported into. Nothing is read from argv/env for
// credentials, so they never end up in shell history.
//
// NOT safe to run twice: exercises are skipped if one with the same name
// already exists in the target account, but templates and sessions are
// always created fresh, so a second run duplicates every session and
// template. If a run fails partway through, either extend this script to
// resume, or clean up the partial import via the DB and start over.
//
// Backdating: sets and sessions carry logged_at/completed_at directly, via
// backend support added alongside this script (PATCH /sessions/:id accepts
// completed_at; sets accept logged_at on create and patch). The old export
// has no explicit session-level completedAt (and lastEditedAt is only
// present on 2 of 99 sessions in the backup this was written against), so
// this uses the latest per-set loggedAt in the session as the closest
// available proxy for "when it ended", falling back to lastEditedAt then
// startedAt if a session somehow has no logged sets at all. Note POST
// /sessions/:id/complete always sets completed_at = now() itself, so the
// backdate has to happen as a PATCH *after* calling complete, not before -
// that ordering matters if you're extending this script.
//
// Known backend limitation this script still can't work around:
// - No /session-templates/:id/exercises route yet, so templates import as
//   name-only shells; their planned exercises/sets are dropped (reported at
//   the end, not silently).

import { readFile } from 'node:fs/promises';
import * as readline from 'node:readline';

const apiFlagIndex = process.argv.indexOf('--api');
const API = apiFlagIndex !== -1 ? process.argv[apiFlagIndex + 1] : 'http://localhost:3000';

const filePath = process.argv[2];
if (!filePath || filePath.startsWith('--')) {
  console.error('Usage: node scripts/import-legacy-backup.mjs <path-to-backup.json> [--api <url>]');
  process.exit(1);
}

function prompt(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(answer); }));
}

function promptPassword(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let password = '';
    const onData = (char) => {
      if (char === '\n' || char === '\r' || char === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(password);
      } else if (char === '\u0003') {
        process.exit(1); // Ctrl-C
      } else if (char === '\u007f') {
        password = password.slice(0, -1);
        process.stdout.write('\b \b');
      } else {
        password += char;
        process.stdout.write('*');
      }
    };
    stdin.on('data', onData);
  });
}

let cookie = null;
async function api(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${method} ${path} -> ${res.status} ${text}`);
  }
  if (res.status === 204) return undefined;
  const text = await res.text();
  return text ? JSON.parse(text) : undefined;
}

async function main() {
  console.log(`Reading ${filePath}...`);
  const raw = JSON.parse(await readFile(filePath, 'utf8'));
  const exerciseLibrary = raw.mainDocument?.exerciseLibrary ?? {};
  const templates = raw.sessionTemplates ?? {};
  const sessions = raw.completedSessions ?? {};
  const templateCount = Object.keys(templates).length;
  const sessionCount = Object.keys(sessions).length;

  console.log(`Backup for "${raw.mainDocument?.displayName}": ${Object.keys(exerciseLibrary).length} exercises, ${templateCount} templates, ${sessionCount} completed sessions.\n`);

  const email = await prompt('Email to import into: ');
  const password = await promptPassword('Password: ');

  console.log('Logging in...');
  await api('POST', '/auth/login', { email, password });
  const me = await api('GET', '/auth/me');
  console.log(`Logged in as ${me.display_name} <${me.email}>\n`);

  const confirm = await prompt(
    `This creates ${Object.keys(exerciseLibrary).length} exercises, ${templateCount} templates, and ${sessionCount} sessions in THIS account. ` +
      `Re-running duplicates templates and sessions (exercises are skipped if already present by name). Continue? (yes/no) `
  );
  if (confirm.trim().toLowerCase() !== 'yes') {
    console.log('Aborted.');
    return;
  }

  // --- exercises: idempotent, skip ones that already exist by name ---
  console.log('\nImporting exercise library...');
  const existing = await api('GET', '/exercises');
  const exerciseIdByName = new Map(existing.map((e) => [e.name, e.id]));
  for (const [name, ex] of Object.entries(exerciseLibrary)) {
    if (exerciseIdByName.has(name)) continue;
    const created = await api('POST', '/exercises', {
      name,
      aliases: ex.aliases ?? [],
      notes: ex.notes ?? '',
      tags: ex.tags ?? [],
    });
    exerciseIdByName.set(name, created.id);
  }
  console.log(`  ${exerciseIdByName.size} exercises available (${Object.keys(exerciseLibrary).length - (exerciseIdByName.size - existing.length)} created, rest already existed).`);

  // --- templates: name only, backend has no route for template exercises yet ---
  console.log('\nImporting session templates...');
  const templateIdByOldUrl = new Map();
  let skippedTemplateExercises = 0;
  for (const [oldUrl, tpl] of Object.entries(templates)) {
    const created = await api('POST', '/session-templates', { name: tpl.name });
    templateIdByOldUrl.set(oldUrl, created.id);
    skippedTemplateExercises += (tpl.exercises ?? []).length;
  }
  console.log(`  ${templateCount} templates created (${skippedTemplateExercises} planned exercises across them dropped - see script header).`);

  // --- sessions ---
  console.log(`\nImporting ${sessionCount} sessions...`);
  let i = 0;
  let setCount = 0;
  let emptySetCount = 0;
  for (const session of Object.values(sessions)) {
    i++;
    const template_id = session.template ? (templateIdByOldUrl.get(session.template) ?? null) : null;
    const created = await api('POST', '/sessions', { template_id, kind: 'strength' });
    await api('PATCH', `/sessions/${created.id}`, { started_at: session.startedAt });

    // Sets never ticked off in v1 have no loggedAt; without a fallback the
    // backend would stamp them with the time of the import.
    let latestLoggedAt = null;
    for (const ex of session.exercises ?? []) {
      for (const set of ex.sets ?? []) {
        if (set.loggedAt && (!latestLoggedAt || set.loggedAt > latestLoggedAt)) latestLoggedAt = set.loggedAt;
      }
    }
    const endedAt = latestLoggedAt ?? session.lastEditedAt ?? session.startedAt;

    for (const ex of session.exercises ?? []) {
      const exercise_id = exerciseIdByName.get(ex.name);
      if (!exercise_id) {
        console.warn(`\n  [session ${i}] unknown exercise "${ex.name}", skipping its sets`);
        continue;
      }
      const loggedEx = await api('POST', `/sessions/${created.id}/exercises`, { exercise_id });
      for (const set of ex.sets ?? []) {
        if (!set.weight_kg && !set.reps && !set.duration_seconds && !set.notes) {
          emptySetCount++;
          continue;
        }
        await api('POST', `/sessions/${created.id}/exercises/${loggedEx.id}/sets`, {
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
    // has to be a follow-up PATCH, not part of the same call.
    await api('POST', `/sessions/${created.id}/complete`);
    await api('PATCH', `/sessions/${created.id}`, { completed_at: endedAt });
    process.stdout.write(`\r  ${i}/${sessionCount} sessions imported (${setCount} sets so far)`);
  }
  if (emptySetCount > 0) console.log(`\n  Skipped ${emptySetCount} empty sets.`);
  console.log('\n\nDone.');
}

main().catch((err) => {
  console.error('\nImport failed:', err.message);
  process.exit(1);
});
