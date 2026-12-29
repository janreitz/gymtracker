// Talks to the real axum/sqlx backend (see ../../DESIGN.md and ../../backend)
// over same-origin `/api`, proxied to the backend by vite.config.js in dev
// (a production reverse proxy does the equivalent - this avoids CORS
// entirely rather than dealing with credentialed cross-origin fetch).
//
// The frontend's types (types.ts, client.ts) use the same snake_case field
// names as the Rust structs on purpose, so most response bodies need no
// per-field conversion at all - a JSON response is already shaped like the
// TS type. What's left to handle by hand:
//
// - Responses are flatter than the frontend's nested types. `GET /sessions`
//   and `GET /sessions/:id` return bare session rows with no `exercises` or
//   `collaborators`; those are separate endpoints
//   (`/sessions/:id/exercises`, `/sessions/:id/exercises/:eid/sets`,
//   `/sessions/:id/collaborators`) that this client fans out to and
//   assembles client-side. Same shape for session templates in principle,
//   but see the gap noted below.
// - `null` (Rust `Option::None`) becomes `undefined` for optional fields,
//   since that's the frontend's convention (`weight_kg?: number`, not
//   `number | null`).
// - `ExerciseResponse`/`SessionResponse`/`SessionTemplateResponse` don't
//   include `owner_id`/`created_by`/`last_edited_by`, and `/auth/me` doesn't
//   include `created_at`. Those frontend fields get a best-effort fallback
//   to the current user's id (correct for everything owned outright; only
//   approximate for a session/template you access as a collaborator, since
//   there's no way to recover the real owner from these responses).
// - `POST /auth/register` and `POST /auth/login` return no body (just a
//   Set-Cookie header) - the user object comes from a follow-up
//   `GET /auth/me`.
//
// Known gap: there is no `/session-templates/:id/exercises` route (or
// sets route) on the backend yet, even though `logged_exercises` has a
// nullable `template_id` FK for it in the schema/migrations. Templates
// therefore always come back with `exercises: []` here, and editing a
// template's exercise list throws instead of silently no-opping - surface
// that to whoever's driving the UI rather than hide it. Same reason
// "start session from template" doesn't currently pre-fill exercises: the
// backend's `create_session` handler doesn't copy them (nothing to copy
// from). Worth raising with the backend side once template editing is
// wanted.

import {
  Uuid,
  User,
  Exercise,
  ExerciseKind,
  WorkoutSession,
  SessionTemplate,
  SessionKind,
  ExerciseSet,
  LoggedExercise,
  Collaborator,
  CollaboratorRole,
  CollaboratorResource,
  HeartRateSample,
  GpsPoint,
} from '../types';
import {
  ApiClient,
  ApiError,
  RegisterInput,
  LoginInput,
  ExerciseInput,
  CreateSessionInput,
  UpdateSessionInput,
  CreateSetInput,
  UpdateSetInput,
  AddCollaboratorInput,
  HeartRateSampleInput,
  GpsPointInput,
} from './client';

// import.meta.env.BASE_URL mirrors vite.config.js's `base` (trailing slash
// included), so this stays in sync with wherever the app is mounted instead
// of assuming it owns the site root - see vite.config.js.
const BASE = `${import.meta.env.BASE_URL}api`;

const SAVE_SET_TIMEOUT_MS = 20_000;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, {
    ...init,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const message = await res.text().catch(() => '');
    throw new ApiError(message || res.statusText, res.status);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

function get<T>(path: string): Promise<T> {
  return request<T>(path);
}
function post<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return request<T>(path, { method: 'POST', body: body !== undefined ? JSON.stringify(body) : undefined, signal });
}
function patchReq<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
}
function del(path: string): Promise<void> {
  return request<void>(path, { method: 'DELETE' });
}

// --- response row shapes (snake_case, mirroring main.rs structs) ---

interface UserRow {
  id: string;
  email: string;
  display_name: string;
}

interface ExerciseRow {
  id: string;
  name: string;
  aliases: string[];
  notes: string | null;
  tags: string[];
  kind: string;
  created_at: string;
  last_edited_at: string;
}

interface SessionTemplateRow {
  id: string;
  name: string;
  kind: string;
  created_at: string;
  last_edited_at: string;
}

interface SessionRow {
  id: string;
  template_id: string | null;
  kind: string;
  started_at: string;
  completed_at: string | null;
  avg_heart_rate_bpm: number | null;
  max_heart_rate_bpm: number | null;
}

interface LoggedExerciseRow {
  id: string;
  exercise_id: string;
  exercise_name: string;
  position: number;
}

interface LoggedSetRow {
  id: string;
  position: number;
  logged_at: string;
  logged_by: string;
  performed_by: string;
  weight_kg: number | null;
  weight_display_unit: string | null;
  reps: number | null;
  duration_seconds: number | null;
  duration_display_unit: string | null;
  distance_meters: number | null;
  distance_display_unit: string | null;
  notes: string | null;
}

interface CollaboratorRow {
  user_id: string;
  email: string;
  display_name: string;
  role: CollaboratorRole;
  invited_at: string;
}

interface HeartRateSampleRow {
  id: string;
  recorded_at: string;
  bpm: number;
}

interface GpsPointRow {
  id: string;
  recorded_at: string;
  latitude: number;
  longitude: number;
  elevation_meters: number | null;
  accuracy_meters: number | null;
}

function mapUser(row: UserRow): User {
  return { id: row.id, email: row.email, display_name: row.display_name, created_at: '' };
}

function mapExercise(row: ExerciseRow, user_id: Uuid): Exercise {
  return {
    id: row.id,
    owner_id: user_id,
    name: row.name,
    aliases: row.aliases,
    notes: row.notes ?? '',
    tags: row.tags,
    kind: row.kind as ExerciseKind,
    created_at: row.created_at,
    created_by: user_id,
    last_edited_at: row.last_edited_at,
    last_edited_by: user_id,
  };
}

function mapCollaborator(row: CollaboratorRow): Collaborator {
  return { user_id: row.user_id, display_name: row.display_name, role: row.role, invited_at: row.invited_at };
}

function mapHeartRateSample(row: HeartRateSampleRow, session_id: Uuid): HeartRateSample {
  return { id: row.id, session_id, recorded_at: row.recorded_at, bpm: row.bpm };
}

function mapGpsPoint(row: GpsPointRow, session_id: Uuid): GpsPoint {
  return {
    id: row.id,
    session_id,
    recorded_at: row.recorded_at,
    latitude: row.latitude,
    longitude: row.longitude,
    elevation_meters: row.elevation_meters ?? undefined,
    accuracy_meters: row.accuracy_meters ?? undefined,
  };
}

function mapSet(row: LoggedSetRow, logged_exercise_id: Uuid): ExerciseSet {
  return {
    id: row.id,
    logged_exercise_id,
    position: row.position,
    logged_at: row.logged_at,
    logged_by: row.logged_by,
    performed_by: row.performed_by,
    weight_kg: row.weight_kg ?? undefined,
    weight_display_unit: row.weight_display_unit ?? undefined,
    reps: row.reps ?? undefined,
    duration_seconds: row.duration_seconds ?? undefined,
    duration_display_unit: row.duration_display_unit ?? undefined,
    distance_meters: row.distance_meters ?? undefined,
    distance_display_unit: row.distance_display_unit ?? undefined,
    notes: row.notes ?? undefined,
  };
}

export class RestApiClient implements ApiClient {
  private cachedUserId: Uuid | null = null;

  private async getUserId(): Promise<Uuid> {
    if (this.cachedUserId) return this.cachedUserId;
    const user = await this.me();
    if (!user) throw new ApiError('Not authenticated', 401);
    return user.id;
  }

  // --- auth ---

  async register(input: RegisterInput): Promise<User> {
    await post<void>('/auth/register', { email: input.email, password: input.password, display_name: input.display_name });
    return this.login({ email: input.email, password: input.password });
  }

  async login(input: LoginInput): Promise<User> {
    await post<void>('/auth/login', input);
    const user = await this.me();
    if (!user) throw new ApiError('Login succeeded but /auth/me failed', 500);
    return user;
  }

  async logout(): Promise<void> {
    await post<void>('/auth/logout');
    this.cachedUserId = null;
  }

  async me(): Promise<User | null> {
    try {
      const row = await get<UserRow>('/auth/me');
      this.cachedUserId = row.id;
      return mapUser(row);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }
  }

  // --- exercise library ---

  async listExercises(): Promise<Exercise[]> {
    const user_id = await this.getUserId();
    const rows = await get<ExerciseRow[]>('/exercises');
    return rows.map((r) => mapExercise(r, user_id));
  }

  async createExercise(input: ExerciseInput): Promise<Exercise> {
    const user_id = await this.getUserId();
    const row = await post<ExerciseRow>('/exercises', input);
    return mapExercise(row, user_id);
  }

  async updateExercise(id: Uuid, patch: Partial<ExerciseInput>): Promise<Exercise> {
    const user_id = await this.getUserId();
    const row = await patchReq<ExerciseRow>(`/exercises/${id}`, patch);
    return mapExercise(row, user_id);
  }

  async deleteExercise(id: Uuid): Promise<void> {
    await del(`/exercises/${id}`);
  }

  async mergeExercise(id: Uuid, into_id: Uuid): Promise<Exercise> {
    const user_id = await this.getUserId();
    const row = await post<ExerciseRow>(`/exercises/${id}/merge`, { into_id });
    return mapExercise(row, user_id);
  }

  // --- session templates ---
  //
  // Always `exercises: []` - see the module comment on the missing
  // /session-templates/:id/exercises route.

  private async assembleTemplate(row: SessionTemplateRow, user_id: Uuid): Promise<SessionTemplate> {
    const collaborators = await this.fetchCollaboratorsLenient(`/session-templates/${row.id}/collaborators`);
    return {
      id: row.id,
      owner_id: user_id,
      name: row.name,
      kind: row.kind as SessionKind,
      created_at: row.created_at,
      created_by: user_id,
      last_edited_at: row.last_edited_at,
      last_edited_by: user_id,
      exercises: [],
      collaborators,
    };
  }

  async listSessionTemplates(): Promise<SessionTemplate[]> {
    const user_id = await this.getUserId();
    const rows = await get<SessionTemplateRow[]>('/session-templates');
    return Promise.all(rows.map((r) => this.assembleTemplate(r, user_id)));
  }

  async getSessionTemplate(id: Uuid): Promise<SessionTemplate> {
    const user_id = await this.getUserId();
    const row = await get<SessionTemplateRow>(`/session-templates/${id}`);
    return this.assembleTemplate(row, user_id);
  }

  async createSessionTemplate(input: { name: string; kind?: SessionKind }): Promise<SessionTemplate> {
    const user_id = await this.getUserId();
    const row = await post<SessionTemplateRow>('/session-templates', input);
    return this.assembleTemplate(row, user_id);
  }

  async updateSessionTemplate(id: Uuid, patch: Partial<{ name: string; kind: SessionKind }>): Promise<SessionTemplate> {
    const user_id = await this.getUserId();
    const row = await patchReq<SessionTemplateRow>(`/session-templates/${id}`, patch);
    return this.assembleTemplate(row, user_id);
  }

  async deleteSessionTemplate(id: Uuid): Promise<void> {
    await del(`/session-templates/${id}`);
  }

  // --- sessions ---

  private async hydrateExercises(basePath: string, session_id: Uuid): Promise<LoggedExercise[]> {
    const rows = await get<LoggedExerciseRow[]>(`${basePath}/exercises`);
    return Promise.all(
      rows.map(async (row) => {
        const setRows = await get<LoggedSetRow[]>(`${basePath}/exercises/${row.id}/sets`);
        const loggedExercise: LoggedExercise = {
          id: row.id,
          session_id,
          template_id: null,
          exercise_id: row.exercise_id,
          position: row.position,
          sets: setRows.map((s) => mapSet(s, row.id)),
        };
        return loggedExercise;
      })
    );
  }

  // GET .../collaborators requires owner-level access on the backend, so a
  // session/template you only have viewer/editor access to 403s here -
  // treat that the same as "nothing to show" rather than failing the whole
  // session load.
  private async fetchCollaboratorsLenient(path: string): Promise<Collaborator[]> {
    try {
      const rows = await get<CollaboratorRow[]>(path);
      return rows.map(mapCollaborator);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) return [];
      throw e;
    }
  }

  private async assembleSession(row: SessionRow, user_id: Uuid): Promise<WorkoutSession> {
    const basePath = `/sessions/${row.id}`;
    const [exercises, collaborators] = await Promise.all([
      this.hydrateExercises(basePath, row.id),
      this.fetchCollaboratorsLenient(`${basePath}/collaborators`),
    ]);
    return {
      id: row.id,
      owner_id: user_id,
      template_id: row.template_id,
      kind: row.kind as SessionKind,
      started_at: row.started_at,
      completed_at: row.completed_at,
      avg_heart_rate_bpm: row.avg_heart_rate_bpm ?? undefined,
      max_heart_rate_bpm: row.max_heart_rate_bpm ?? undefined,
      created_by: user_id,
      last_edited_at: row.started_at,
      last_edited_by: user_id,
      exercises,
      collaborators,
    };
  }

  async listSessions(): Promise<WorkoutSession[]> {
    const user_id = await this.getUserId();
    const rows = await get<SessionRow[]>('/sessions');
    return Promise.all(rows.map((r) => this.assembleSession(r, user_id)));
  }

  async getSession(id: Uuid): Promise<WorkoutSession> {
    const user_id = await this.getUserId();
    const row = await get<SessionRow>(`/sessions/${id}`);
    return this.assembleSession(row, user_id);
  }

  async createSession(input: CreateSessionInput): Promise<WorkoutSession> {
    const user_id = await this.getUserId();
    const row = await post<SessionRow>('/sessions', { template_id: input.template_id ?? null, kind: input.kind });
    return this.assembleSession(row, user_id);
  }

  async updateSession(id: Uuid, patch: UpdateSessionInput): Promise<WorkoutSession> {
    const user_id = await this.getUserId();
    const row = await patchReq<SessionRow>(`/sessions/${id}`, { started_at: patch.started_at, completed_at: patch.completed_at });
    return this.assembleSession(row, user_id);
  }

  async completeSession(id: Uuid): Promise<WorkoutSession> {
    const user_id = await this.getUserId();
    const row = await post<SessionRow>(`/sessions/${id}/complete`);
    return this.assembleSession(row, user_id);
  }

  async deleteSession(id: Uuid): Promise<void> {
    await del(`/sessions/${id}`);
  }

  // --- exercises logged within a session/template ---

  async addLoggedExercise(parent: CollaboratorResource, exercise_id: Uuid): Promise<LoggedExercise> {
    if (parent.type === 'template') {
      throw new ApiError('Editing a template’s exercises is not supported by the backend yet', 501);
    }
    const row = await post<LoggedExerciseRow>(`/sessions/${parent.id}/exercises`, { exercise_id });
    return { id: row.id, session_id: parent.id, template_id: null, exercise_id: row.exercise_id, position: row.position, sets: [] };
  }

  async removeLoggedExercise(parent: CollaboratorResource, logged_exercise_id: Uuid): Promise<void> {
    if (parent.type === 'template') {
      throw new ApiError('Editing a template’s exercises is not supported by the backend yet', 501);
    }
    await del(`/sessions/${parent.id}/exercises/${logged_exercise_id}`);
  }

  // --- sets ---

  async addSet(parent: CollaboratorResource, logged_exercise_id: Uuid, input: CreateSetInput): Promise<ExerciseSet> {
    if (parent.type === 'template') {
      throw new ApiError('Editing a template’s exercises is not supported by the backend yet', 501);
    }
    // Gives up after a while instead of waiting forever on bad gym wifi, so
    // the set can go back to being unlogged (see WorkoutScreen's log).
    const row = await post<LoggedSetRow>(
      `/sessions/${parent.id}/exercises/${logged_exercise_id}/sets`,
      input,
      AbortSignal.timeout?.(SAVE_SET_TIMEOUT_MS)
    );
    return mapSet(row, logged_exercise_id);
  }

  async updateSet(parent: CollaboratorResource, logged_exercise_id: Uuid, set_id: Uuid, patch: UpdateSetInput): Promise<ExerciseSet> {
    if (parent.type === 'template') {
      throw new ApiError('Editing a template’s exercises is not supported by the backend yet', 501);
    }
    const row = await patchReq<LoggedSetRow>(`/sessions/${parent.id}/exercises/${logged_exercise_id}/sets/${set_id}`, patch);
    return mapSet(row, logged_exercise_id);
  }

  async deleteSet(parent: CollaboratorResource, logged_exercise_id: Uuid, set_id: Uuid): Promise<void> {
    if (parent.type === 'template') {
      throw new ApiError('Editing a template’s exercises is not supported by the backend yet', 501);
    }
    await del(`/sessions/${parent.id}/exercises/${logged_exercise_id}/sets/${set_id}`);
  }

  // --- collaborators ---

  private collaboratorsPath(resource: CollaboratorResource): string {
    return resource.type === 'session' ? `/sessions/${resource.id}/collaborators` : `/session-templates/${resource.id}/collaborators`;
  }

  async listCollaborators(resource: CollaboratorResource): Promise<Collaborator[]> {
    return this.fetchCollaboratorsLenient(this.collaboratorsPath(resource));
  }

  async addCollaborator(resource: CollaboratorResource, input: AddCollaboratorInput): Promise<Collaborator> {
    const row = await post<CollaboratorRow>(this.collaboratorsPath(resource), input);
    return mapCollaborator(row);
  }

  async updateCollaboratorRole(resource: CollaboratorResource, user_id: Uuid, role: CollaboratorRole): Promise<Collaborator> {
    const row = await patchReq<CollaboratorRow>(`${this.collaboratorsPath(resource)}/${user_id}`, { role });
    return mapCollaborator(row);
  }

  async removeCollaborator(resource: CollaboratorResource, user_id: Uuid): Promise<void> {
    await del(`${this.collaboratorsPath(resource)}/${user_id}`);
  }

  // --- heart rate samples ---

  async listHeartRateSamples(session_id: Uuid): Promise<HeartRateSample[]> {
    const rows = await get<HeartRateSampleRow[]>(`/sessions/${session_id}/heart-rate-samples`);
    return rows.map((r) => mapHeartRateSample(r, session_id));
  }

  async addHeartRateSamples(session_id: Uuid, samples: HeartRateSampleInput[]): Promise<HeartRateSample[]> {
    const rows = await post<HeartRateSampleRow[]>(`/sessions/${session_id}/heart-rate-samples`, { samples });
    return rows.map((r) => mapHeartRateSample(r, session_id));
  }

  // --- GPS points ---

  async listGpsPoints(session_id: Uuid): Promise<GpsPoint[]> {
    const rows = await get<GpsPointRow[]>(`/sessions/${session_id}/gps-points`);
    return rows.map((r) => mapGpsPoint(r, session_id));
  }

  async addGpsPoints(session_id: Uuid, points: GpsPointInput[]): Promise<GpsPoint[]> {
    const rows = await post<GpsPointRow[]>(`/sessions/${session_id}/gps-points`, { points });
    return rows.map((r) => mapGpsPoint(r, session_id));
  }
}
