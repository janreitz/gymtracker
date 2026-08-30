// Pre-backend in-memory stand-in for the real axum/sqlx backend, used while
// the frontend rewrite proceeded ahead of the API existing (see DESIGN.md
// "Cross-session dependency"). The real backend has existed for a long time
// now and RestApiClient (restClient.ts) is the only client actually wired
// into src/api/index.ts - this file isn't imported anywhere at runtime.
// Kept type-conformant with ApiClient rather than deleted outright since
// removing it is a judgment call (see client.ts's header comment); update
// it alongside interface changes if you keep it, or just delete it.
//
// State persists to localStorage so it survives page reloads during dev.
// Resets if the shape changes - bump MOCK_STORE_VERSION when editing the
// seed data or row shapes below.

import {
  Uuid,
  User,
  Exercise,
  WorkoutSession,
  SessionTemplate,
  SessionKind,
  ExerciseSet,
  LoggedExercise,
  Collaborator,
  CollaboratorRole,
  CollaboratorResource,
  HeartRateSample,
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
} from './client';

const MOCK_STORE_VERSION = 4;
const STORAGE_KEY = 'gymtracker-mock-store-v' + MOCK_STORE_VERSION;
const AUTH_KEY = 'gymtracker-mock-auth-user-id';
const LATENCY_MS = 120;

interface SessionRow {
  id: Uuid;
  owner_id: Uuid;
  template_id: Uuid | null;
  kind: SessionKind;
  started_at: string;
  completed_at: string | null;
  created_by: Uuid;
  last_edited_at: string;
  last_edited_by: Uuid;
}

interface TemplateRow {
  id: Uuid;
  owner_id: Uuid;
  name: string;
  kind: SessionKind;
  created_at: string;
  created_by: Uuid;
  last_edited_at: string;
  last_edited_by: Uuid;
}

interface LoggedExerciseRow {
  id: Uuid;
  session_id: Uuid | null;
  template_id: Uuid | null;
  exercise_id: Uuid;
  position: number;
}

interface CollaboratorRow {
  resourceType: 'session' | 'template';
  resourceId: Uuid;
  user_id: Uuid;
  role: CollaboratorRole;
  invited_at: string;
}

interface Credential {
  user_id: Uuid;
  password: string; // mock only - the real backend argon2-hashes this server side
}

interface Store {
  users: User[];
  credentials: Credential[];
  exercises: Exercise[];
  sessionRows: SessionRow[];
  templateRows: TemplateRow[];
  loggedExerciseRows: LoggedExerciseRow[];
  setRows: ExerciseSet[];
  collaboratorRows: CollaboratorRow[];
  heartRateSampleRows: HeartRateSample[];
}

function uuid(): Uuid {
  return crypto.randomUUID();
}

function now(): string {
  return new Date().toISOString();
}

function delay<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), LATENCY_MS));
}

function seedStore(): Store {
  const user_id = uuid();
  const user: User = {
    id: user_id,
    email: 'demo@example.com',
    display_name: 'Demo User',
    created_at: now(),
  };

  const benchId = uuid();
  const squatId = uuid();
  const exercises: Exercise[] = [
    {
      id: benchId,
      owner_id: user_id,
      name: 'Bench Press',
      aliases: [],
      notes: '',
      tags: ['strength'],
      created_at: now(),
      created_by: user_id,
      last_edited_at: now(),
      last_edited_by: user_id,
    },
    {
      id: squatId,
      owner_id: user_id,
      name: 'Squat',
      aliases: [],
      notes: '',
      tags: ['strength'],
      created_at: now(),
      created_by: user_id,
      last_edited_at: now(),
      last_edited_by: user_id,
    },
  ];

  const session_id = uuid();
  const started_at = new Date(Date.now() - 1000 * 60 * 60 * 24 * 2).toISOString();
  const sessionRows: SessionRow[] = [
    {
      id: session_id,
      owner_id: user_id,
      template_id: null,
      kind: 'strength',
      started_at,
      completed_at: started_at,
      created_by: user_id,
      last_edited_at: started_at,
      last_edited_by: user_id,
    },
  ];

  const logged_exercise_id = uuid();
  const loggedExerciseRows: LoggedExerciseRow[] = [
    { id: logged_exercise_id, session_id, template_id: null, exercise_id: benchId, position: 0 },
  ];

  const setRows: ExerciseSet[] = [
    {
      id: uuid(),
      logged_exercise_id,
      position: 0,
      logged_at: started_at,
      logged_by: user_id,
      performed_by: user_id,
      weight_kg: 40,
      weight_display_unit: 'kg',
      reps: 8,
      notes: '',
    },
    {
      id: uuid(),
      logged_exercise_id,
      position: 1,
      logged_at: started_at,
      logged_by: user_id,
      performed_by: user_id,
      weight_kg: 45,
      weight_display_unit: 'kg',
      reps: 6,
      notes: '',
    },
  ];

  return {
    users: [user],
    credentials: [{ user_id, password: 'demo1234' }],
    exercises,
    sessionRows,
    templateRows: [],
    loggedExerciseRows,
    setRows,
    collaboratorRows: [],
    heartRateSampleRows: [],
  };
}

function loadStore(): Store {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    try {
      return JSON.parse(raw) as Store;
    } catch {
      // fall through to reseed
    }
  }
  const seeded = seedStore();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
  return seeded;
}

export class MockApiClient implements ApiClient {
  private store: Store;
  private currentUserId: Uuid | null;

  constructor() {
    this.store = loadStore();
    this.currentUserId = localStorage.getItem(AUTH_KEY);
  }

  private persist() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.store));
  }

  private requireUser(): User {
    const user = this.store.users.find((u) => u.id === this.currentUserId);
    if (!user) throw new ApiError('Not authenticated', 401);
    return user;
  }

  private assembleSet(row: ExerciseSet): ExerciseSet {
    return { ...row };
  }

  private assembleLoggedExercise(row: LoggedExerciseRow): LoggedExercise {
    return {
      id: row.id,
      session_id: row.session_id,
      template_id: row.template_id,
      exercise_id: row.exercise_id,
      position: row.position,
      sets: this.store.setRows
        .filter((s) => s.logged_exercise_id === row.id)
        .sort((a, b) => a.position - b.position)
        .map(this.assembleSet),
    };
  }

  private assembleCollaborators(type: 'session' | 'template', resourceId: Uuid): Collaborator[] {
    return this.store.collaboratorRows
      .filter((c) => c.resourceType === type && c.resourceId === resourceId)
      .map((c) => {
        const u = this.store.users.find((u) => u.id === c.user_id);
        return {
          user_id: c.user_id,
          display_name: u?.display_name ?? 'Unknown',
          role: c.role,
          invited_at: c.invited_at,
        };
      });
  }

  private canAccess(owner_id: Uuid, type: 'session' | 'template', resourceId: Uuid, requireEdit: boolean): boolean {
    const user = this.requireUser();
    if (owner_id === user.id) return true;
    const collab = this.store.collaboratorRows.find(
      (c) => c.resourceType === type && c.resourceId === resourceId && c.user_id === user.id
    );
    if (!collab) return false;
    return requireEdit ? collab.role === 'editor' : true;
  }

  private assembleSession(row: SessionRow): WorkoutSession {
    return {
      id: row.id,
      owner_id: row.owner_id,
      template_id: row.template_id,
      kind: row.kind,
      started_at: row.started_at,
      completed_at: row.completed_at,
      created_by: row.created_by,
      last_edited_at: row.last_edited_at,
      last_edited_by: row.last_edited_by,
      exercises: this.store.loggedExerciseRows
        .filter((le) => le.session_id === row.id)
        .sort((a, b) => a.position - b.position)
        .map((le) => this.assembleLoggedExercise(le)),
      collaborators: this.assembleCollaborators('session', row.id),
    };
  }

  private assembleTemplate(row: TemplateRow): SessionTemplate {
    return {
      id: row.id,
      owner_id: row.owner_id,
      name: row.name,
      kind: row.kind,
      created_at: row.created_at,
      created_by: row.created_by,
      last_edited_at: row.last_edited_at,
      last_edited_by: row.last_edited_by,
      exercises: this.store.loggedExerciseRows
        .filter((le) => le.template_id === row.id)
        .sort((a, b) => a.position - b.position)
        .map((le) => this.assembleLoggedExercise(le)),
      collaborators: this.assembleCollaborators('template', row.id),
    };
  }

  private findSessionRowOrThrow(id: Uuid): SessionRow {
    const row = this.store.sessionRows.find((s) => s.id === id);
    if (!row) throw new ApiError(`Session ${id} not found`, 404);
    return row;
  }

  private findTemplateRowOrThrow(id: Uuid): TemplateRow {
    const row = this.store.templateRows.find((t) => t.id === id);
    if (!row) throw new ApiError(`Template ${id} not found`, 404);
    return row;
  }

  private findLoggedExerciseRowOrThrow(id: Uuid): LoggedExerciseRow {
    const row = this.store.loggedExerciseRows.find((le) => le.id === id);
    if (!row) throw new ApiError(`Logged exercise ${id} not found`, 404);
    return row;
  }

  // --- auth ---

  async register(input: RegisterInput): Promise<User> {
    if (this.store.users.some((u) => u.email === input.email)) {
      throw new ApiError('Email already registered', 409);
    }
    const user: User = { id: uuid(), email: input.email, display_name: input.display_name, created_at: now() };
    this.store.users.push(user);
    this.store.credentials.push({ user_id: user.id, password: input.password });
    this.currentUserId = user.id;
    localStorage.setItem(AUTH_KEY, user.id);
    this.persist();
    return delay(user);
  }

  async login(input: LoginInput): Promise<User> {
    const user = this.store.users.find((u) => u.email === input.email);
    const cred = this.store.credentials.find((c) => c.user_id === user?.id);
    if (!user || !cred || cred.password !== input.password) {
      throw new ApiError('Invalid email or password', 401);
    }
    this.currentUserId = user.id;
    localStorage.setItem(AUTH_KEY, user.id);
    return delay(user);
  }

  async logout(): Promise<void> {
    this.currentUserId = null;
    localStorage.removeItem(AUTH_KEY);
    return delay(undefined);
  }

  async me(): Promise<User | null> {
    const user = this.store.users.find((u) => u.id === this.currentUserId) ?? null;
    return delay(user);
  }

  // --- exercises ---

  async listExercises(): Promise<Exercise[]> {
    const user = this.requireUser();
    return delay(this.store.exercises.filter((e) => e.owner_id === user.id));
  }

  async createExercise(input: ExerciseInput): Promise<Exercise> {
    const user = this.requireUser();
    const exercise: Exercise = {
      id: uuid(),
      owner_id: user.id,
      ...input,
      created_at: now(),
      created_by: user.id,
      last_edited_at: now(),
      last_edited_by: user.id,
    };
    this.store.exercises.push(exercise);
    this.persist();
    return delay(exercise);
  }

  async updateExercise(id: Uuid, patch: Partial<ExerciseInput>): Promise<Exercise> {
    const user = this.requireUser();
    const exercise = this.store.exercises.find((e) => e.id === id);
    if (!exercise) throw new ApiError(`Exercise ${id} not found`, 404);
    Object.assign(exercise, patch, { last_edited_at: now(), last_edited_by: user.id });
    this.persist();
    return delay(exercise);
  }

  async deleteExercise(id: Uuid): Promise<void> {
    this.requireUser();
    this.store.exercises = this.store.exercises.filter((e) => e.id !== id);
    this.persist();
    return delay(undefined);
  }

  // --- session templates ---

  async listSessionTemplates(): Promise<SessionTemplate[]> {
    const user = this.requireUser();
    return delay(
      this.store.templateRows
        .filter(
          (t) =>
            t.owner_id === user.id ||
            this.store.collaboratorRows.some(
              (c) => c.resourceType === 'template' && c.resourceId === t.id && c.user_id === user.id
            )
        )
        .map((t) => this.assembleTemplate(t))
    );
  }

  async getSessionTemplate(id: Uuid): Promise<SessionTemplate> {
    const row = this.findTemplateRowOrThrow(id);
    if (!this.canAccess(row.owner_id, 'template', id, false)) {
      throw new ApiError('Forbidden', 403);
    }
    return delay(this.assembleTemplate(row));
  }

  async createSessionTemplate(input: { name: string; kind?: SessionKind }): Promise<SessionTemplate> {
    const user = this.requireUser();
    const row: TemplateRow = {
      id: uuid(),
      owner_id: user.id,
      name: input.name,
      kind: input.kind ?? 'strength',
      created_at: now(),
      created_by: user.id,
      last_edited_at: now(),
      last_edited_by: user.id,
    };
    this.store.templateRows.push(row);
    this.persist();
    return delay(this.assembleTemplate(row));
  }

  async updateSessionTemplate(id: Uuid, patch: Partial<{ name: string; kind: SessionKind }>): Promise<SessionTemplate> {
    const user = this.requireUser();
    const row = this.findTemplateRowOrThrow(id);
    if (!this.canAccess(row.owner_id, 'template', id, true)) throw new ApiError('Forbidden', 403);
    Object.assign(row, patch, { last_edited_at: now(), last_edited_by: user.id });
    this.persist();
    return delay(this.assembleTemplate(row));
  }

  async deleteSessionTemplate(id: Uuid): Promise<void> {
    const row = this.findTemplateRowOrThrow(id);
    if (!this.canAccess(row.owner_id, 'template', id, true)) throw new ApiError('Forbidden', 403);
    this.store.templateRows = this.store.templateRows.filter((t) => t.id !== id);
    this.store.loggedExerciseRows = this.store.loggedExerciseRows.filter((le) => le.template_id !== id);
    this.persist();
    return delay(undefined);
  }

  // --- sessions ---

  async listSessions(): Promise<WorkoutSession[]> {
    const user = this.requireUser();
    return delay(
      this.store.sessionRows
        .filter(
          (s) =>
            s.owner_id === user.id ||
            this.store.collaboratorRows.some(
              (c) => c.resourceType === 'session' && c.resourceId === s.id && c.user_id === user.id
            )
        )
        .map((s) => this.assembleSession(s))
    );
  }

  async getSession(id: Uuid): Promise<WorkoutSession> {
    const row = this.findSessionRowOrThrow(id);
    if (!this.canAccess(row.owner_id, 'session', id, false)) throw new ApiError('Forbidden', 403);
    return delay(this.assembleSession(row));
  }

  async createSession(input: CreateSessionInput): Promise<WorkoutSession> {
    const user = this.requireUser();
    const template = input.template_id ? this.store.templateRows.find((t) => t.id === input.template_id) : undefined;
    const row: SessionRow = {
      id: uuid(),
      owner_id: user.id,
      template_id: input.template_id ?? null,
      kind: input.kind ?? template?.kind ?? 'strength',
      started_at: now(),
      completed_at: null,
      created_by: user.id,
      last_edited_at: now(),
      last_edited_by: user.id,
    };
    this.store.sessionRows.push(row);

    if (input.template_id) {
      const templateExercises = this.store.loggedExerciseRows.filter((le) => le.template_id === input.template_id);
      for (const te of templateExercises) {
        const newLoggedExerciseId = uuid();
        this.store.loggedExerciseRows.push({
          id: newLoggedExerciseId,
          session_id: row.id,
          template_id: null,
          exercise_id: te.exercise_id,
          position: te.position,
        });
        // planned sets on the template carry over as unlogged placeholders
        const templateSets = this.store.setRows.filter((s) => s.logged_exercise_id === te.id);
        for (const ts of templateSets) {
          this.store.setRows.push({ ...ts, id: uuid(), logged_exercise_id: newLoggedExerciseId, logged_at: undefined, logged_by: undefined });
        }
      }
    }

    this.persist();
    return delay(this.assembleSession(row));
  }

  async updateSession(id: Uuid, patch: UpdateSessionInput): Promise<WorkoutSession> {
    const user = this.requireUser();
    const row = this.findSessionRowOrThrow(id);
    if (!this.canAccess(row.owner_id, 'session', id, true)) throw new ApiError('Forbidden', 403);
    Object.assign(row, patch, { last_edited_at: now(), last_edited_by: user.id });
    this.persist();
    return delay(this.assembleSession(row));
  }

  async completeSession(id: Uuid): Promise<WorkoutSession> {
    const user = this.requireUser();
    const row = this.findSessionRowOrThrow(id);
    if (!this.canAccess(row.owner_id, 'session', id, true)) throw new ApiError('Forbidden', 403);
    row.completed_at = now();
    row.last_edited_at = now();
    row.last_edited_by = user.id;
    this.persist();
    return delay(this.assembleSession(row));
  }

  async deleteSession(id: Uuid): Promise<void> {
    const row = this.findSessionRowOrThrow(id);
    if (!this.canAccess(row.owner_id, 'session', id, true)) throw new ApiError('Forbidden', 403);
    this.store.sessionRows = this.store.sessionRows.filter((s) => s.id !== id);
    this.store.loggedExerciseRows = this.store.loggedExerciseRows.filter((le) => le.session_id !== id);
    this.persist();
    return delay(undefined);
  }

  // --- logged exercises ---

  async addLoggedExercise(parent: CollaboratorResource, exercise_id: Uuid): Promise<LoggedExercise> {
    this.requireUser();
    const siblings = this.store.loggedExerciseRows.filter((le) =>
      parent.type === 'session' ? le.session_id === parent.id : le.template_id === parent.id
    );
    const row: LoggedExerciseRow = {
      id: uuid(),
      session_id: parent.type === 'session' ? parent.id : null,
      template_id: parent.type === 'template' ? parent.id : null,
      exercise_id,
      position: siblings.length,
    };
    this.store.loggedExerciseRows.push(row);
    this.persist();
    return delay(this.assembleLoggedExercise(row));
  }

  async removeLoggedExercise(_parent: CollaboratorResource, logged_exercise_id: Uuid): Promise<void> {
    this.requireUser();
    this.store.loggedExerciseRows = this.store.loggedExerciseRows.filter((le) => le.id !== logged_exercise_id);
    this.store.setRows = this.store.setRows.filter((s) => s.logged_exercise_id !== logged_exercise_id);
    this.persist();
    return delay(undefined);
  }

  // --- sets ---

  async addSet(_parent: CollaboratorResource, logged_exercise_id: Uuid, input: CreateSetInput): Promise<ExerciseSet> {
    const user = this.requireUser();
    this.findLoggedExerciseRowOrThrow(logged_exercise_id);
    const siblings = this.store.setRows.filter((s) => s.logged_exercise_id === logged_exercise_id);
    const set: ExerciseSet = {
      id: uuid(),
      logged_exercise_id,
      position: siblings.length,
      logged_at: input.logged_at,
      logged_by: user.id,
      performed_by: input.performed_by ?? user.id,
      weight_kg: input.weight_kg,
      weight_display_unit: input.weight_display_unit,
      reps: input.reps,
      duration_seconds: input.duration_seconds,
      duration_display_unit: input.duration_display_unit,
      distance_meters: input.distance_meters,
      distance_display_unit: input.distance_display_unit,
      notes: input.notes,
    };
    this.store.setRows.push(set);
    this.persist();
    return delay(set);
  }

  async updateSet(_parent: CollaboratorResource, _logged_exercise_id: Uuid, set_id: Uuid, patch: UpdateSetInput): Promise<ExerciseSet> {
    this.requireUser();
    const set = this.store.setRows.find((s) => s.id === set_id);
    if (!set) throw new ApiError(`Set ${set_id} not found`, 404);
    Object.assign(set, patch);
    this.persist();
    return delay(set);
  }

  async deleteSet(_parent: CollaboratorResource, _logged_exercise_id: Uuid, set_id: Uuid): Promise<void> {
    this.requireUser();
    this.store.setRows = this.store.setRows.filter((s) => s.id !== set_id);
    this.persist();
    return delay(undefined);
  }

  // --- collaborators ---

  async listCollaborators(resource: CollaboratorResource): Promise<Collaborator[]> {
    this.requireUser();
    return delay(this.assembleCollaborators(resource.type, resource.id));
  }

  async addCollaborator(resource: CollaboratorResource, input: AddCollaboratorInput): Promise<Collaborator> {
    this.requireUser();
    const invitedUser = this.store.users.find((u) => u.email === input.email);
    if (!invitedUser) throw new ApiError(`No user with email ${input.email}`, 404);
    const row: CollaboratorRow = {
      resourceType: resource.type,
      resourceId: resource.id,
      user_id: invitedUser.id,
      role: input.role,
      invited_at: now(),
    };
    this.store.collaboratorRows = this.store.collaboratorRows.filter(
      (c) => !(c.resourceType === resource.type && c.resourceId === resource.id && c.user_id === invitedUser.id)
    );
    this.store.collaboratorRows.push(row);
    this.persist();
    return delay({ user_id: invitedUser.id, display_name: invitedUser.display_name, role: input.role, invited_at: row.invited_at });
  }

  async updateCollaboratorRole(resource: CollaboratorResource, user_id: Uuid, role: CollaboratorRole): Promise<Collaborator> {
    this.requireUser();
    const row = this.store.collaboratorRows.find(
      (c) => c.resourceType === resource.type && c.resourceId === resource.id && c.user_id === user_id
    );
    if (!row) throw new ApiError('Collaborator not found', 404);
    row.role = role;
    this.persist();
    const u = this.store.users.find((u) => u.id === user_id)!;
    return delay({ user_id, display_name: u.display_name, role, invited_at: row.invited_at });
  }

  async removeCollaborator(resource: CollaboratorResource, user_id: Uuid): Promise<void> {
    this.requireUser();
    this.store.collaboratorRows = this.store.collaboratorRows.filter(
      (c) => !(c.resourceType === resource.type && c.resourceId === resource.id && c.user_id === user_id)
    );
    this.persist();
    return delay(undefined);
  }

  // --- heart rate samples ---

  async listHeartRateSamples(session_id: Uuid): Promise<HeartRateSample[]> {
    this.requireUser();
    return delay(
      this.store.heartRateSampleRows
        .filter((r) => r.session_id === session_id)
        .sort((a, b) => a.recorded_at.localeCompare(b.recorded_at))
    );
  }

  async addHeartRateSamples(session_id: Uuid, samples: HeartRateSampleInput[]): Promise<HeartRateSample[]> {
    this.requireUser();
    const rows: HeartRateSample[] = samples.map((s) => ({ id: uuid(), session_id, recorded_at: s.recorded_at, bpm: s.bpm }));
    this.store.heartRateSampleRows.push(...rows);
    this.persist();
    return delay(rows);
  }
}
