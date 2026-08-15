// In-memory stand-in for the real axum/sqlx backend. Stores flat rows and
// assembles nested responses the way the real backend's SQL joins will,
// so the shape of what components receive doesn't change when the real
// client (to be added once the backend exists) swaps in.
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
  ExerciseSet,
  LoggedExercise,
  Collaborator,
  CollaboratorRole,
  CollaboratorResource,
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
} from './client';

const MOCK_STORE_VERSION = 2;
const STORAGE_KEY = 'gymtracker-mock-store-v' + MOCK_STORE_VERSION;
const AUTH_KEY = 'gymtracker-mock-auth-user-id';
const LATENCY_MS = 120;

interface SessionRow {
  id: Uuid;
  ownerId: Uuid;
  templateId: Uuid | null;
  startedAt: string;
  completedAt: string | null;
  createdBy: Uuid;
  lastEditedAt: string;
  lastEditedBy: Uuid;
}

interface TemplateRow {
  id: Uuid;
  ownerId: Uuid;
  name: string;
  createdAt: string;
  createdBy: Uuid;
  lastEditedAt: string;
  lastEditedBy: Uuid;
}

interface LoggedExerciseRow {
  id: Uuid;
  sessionId: Uuid | null;
  templateId: Uuid | null;
  exerciseId: Uuid;
  position: number;
}

interface CollaboratorRow {
  resourceType: 'session' | 'template';
  resourceId: Uuid;
  userId: Uuid;
  role: CollaboratorRole;
  invitedAt: string;
}

interface Credential {
  userId: Uuid;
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
  const userId = uuid();
  const user: User = {
    id: userId,
    email: 'demo@example.com',
    displayName: 'Demo User',
    createdAt: now(),
  };

  const benchId = uuid();
  const squatId = uuid();
  const exercises: Exercise[] = [
    {
      id: benchId,
      ownerId: userId,
      name: 'Bench Press',
      aliases: [],
      notes: '',
      tags: ['strength'],
      createdAt: now(),
      createdBy: userId,
      lastEditedAt: now(),
      lastEditedBy: userId,
    },
    {
      id: squatId,
      ownerId: userId,
      name: 'Squat',
      aliases: [],
      notes: '',
      tags: ['strength'],
      createdAt: now(),
      createdBy: userId,
      lastEditedAt: now(),
      lastEditedBy: userId,
    },
  ];

  const sessionId = uuid();
  const startedAt = new Date(Date.now() - 1000 * 60 * 60 * 24 * 2).toISOString();
  const sessionRows: SessionRow[] = [
    {
      id: sessionId,
      ownerId: userId,
      templateId: null,
      startedAt,
      completedAt: startedAt,
      createdBy: userId,
      lastEditedAt: startedAt,
      lastEditedBy: userId,
    },
  ];

  const loggedExerciseId = uuid();
  const loggedExerciseRows: LoggedExerciseRow[] = [
    { id: loggedExerciseId, sessionId, templateId: null, exerciseId: benchId, position: 0 },
  ];

  const setRows: ExerciseSet[] = [
    {
      id: uuid(),
      loggedExerciseId,
      position: 0,
      loggedAt: startedAt,
      loggedBy: userId,
      performedBy: userId,
      weightKg: 40,
      weightDisplayUnit: 'kg',
      reps: 8,
      notes: '',
    },
    {
      id: uuid(),
      loggedExerciseId,
      position: 1,
      loggedAt: startedAt,
      loggedBy: userId,
      performedBy: userId,
      weightKg: 45,
      weightDisplayUnit: 'kg',
      reps: 6,
      notes: '',
    },
  ];

  return {
    users: [user],
    credentials: [{ userId, password: 'demo1234' }],
    exercises,
    sessionRows,
    templateRows: [],
    loggedExerciseRows,
    setRows,
    collaboratorRows: [],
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
      sessionId: row.sessionId,
      templateId: row.templateId,
      exerciseId: row.exerciseId,
      position: row.position,
      sets: this.store.setRows
        .filter((s) => s.loggedExerciseId === row.id)
        .sort((a, b) => a.position - b.position)
        .map(this.assembleSet),
    };
  }

  private assembleCollaborators(type: 'session' | 'template', resourceId: Uuid): Collaborator[] {
    return this.store.collaboratorRows
      .filter((c) => c.resourceType === type && c.resourceId === resourceId)
      .map((c) => {
        const u = this.store.users.find((u) => u.id === c.userId);
        return {
          userId: c.userId,
          displayName: u?.displayName ?? 'Unknown',
          role: c.role,
          invitedAt: c.invitedAt,
        };
      });
  }

  private canAccess(ownerId: Uuid, type: 'session' | 'template', resourceId: Uuid, requireEdit: boolean): boolean {
    const user = this.requireUser();
    if (ownerId === user.id) return true;
    const collab = this.store.collaboratorRows.find(
      (c) => c.resourceType === type && c.resourceId === resourceId && c.userId === user.id
    );
    if (!collab) return false;
    return requireEdit ? collab.role === 'editor' : true;
  }

  private assembleSession(row: SessionRow): WorkoutSession {
    return {
      id: row.id,
      ownerId: row.ownerId,
      templateId: row.templateId,
      startedAt: row.startedAt,
      completedAt: row.completedAt,
      createdBy: row.createdBy,
      lastEditedAt: row.lastEditedAt,
      lastEditedBy: row.lastEditedBy,
      exercises: this.store.loggedExerciseRows
        .filter((le) => le.sessionId === row.id)
        .sort((a, b) => a.position - b.position)
        .map((le) => this.assembleLoggedExercise(le)),
      collaborators: this.assembleCollaborators('session', row.id),
    };
  }

  private assembleTemplate(row: TemplateRow): SessionTemplate {
    return {
      id: row.id,
      ownerId: row.ownerId,
      name: row.name,
      createdAt: row.createdAt,
      createdBy: row.createdBy,
      lastEditedAt: row.lastEditedAt,
      lastEditedBy: row.lastEditedBy,
      exercises: this.store.loggedExerciseRows
        .filter((le) => le.templateId === row.id)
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
    const user: User = { id: uuid(), email: input.email, displayName: input.displayName, createdAt: now() };
    this.store.users.push(user);
    this.store.credentials.push({ userId: user.id, password: input.password });
    this.currentUserId = user.id;
    localStorage.setItem(AUTH_KEY, user.id);
    this.persist();
    return delay(user);
  }

  async login(input: LoginInput): Promise<User> {
    const user = this.store.users.find((u) => u.email === input.email);
    const cred = this.store.credentials.find((c) => c.userId === user?.id);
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
    return delay(this.store.exercises.filter((e) => e.ownerId === user.id));
  }

  async createExercise(input: ExerciseInput): Promise<Exercise> {
    const user = this.requireUser();
    const exercise: Exercise = {
      id: uuid(),
      ownerId: user.id,
      ...input,
      createdAt: now(),
      createdBy: user.id,
      lastEditedAt: now(),
      lastEditedBy: user.id,
    };
    this.store.exercises.push(exercise);
    this.persist();
    return delay(exercise);
  }

  async updateExercise(id: Uuid, patch: Partial<ExerciseInput>): Promise<Exercise> {
    const user = this.requireUser();
    const exercise = this.store.exercises.find((e) => e.id === id);
    if (!exercise) throw new ApiError(`Exercise ${id} not found`, 404);
    Object.assign(exercise, patch, { lastEditedAt: now(), lastEditedBy: user.id });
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
            t.ownerId === user.id ||
            this.store.collaboratorRows.some(
              (c) => c.resourceType === 'template' && c.resourceId === t.id && c.userId === user.id
            )
        )
        .map((t) => this.assembleTemplate(t))
    );
  }

  async getSessionTemplate(id: Uuid): Promise<SessionTemplate> {
    const row = this.findTemplateRowOrThrow(id);
    if (!this.canAccess(row.ownerId, 'template', id, false)) {
      throw new ApiError('Forbidden', 403);
    }
    return delay(this.assembleTemplate(row));
  }

  async createSessionTemplate(input: { name: string }): Promise<SessionTemplate> {
    const user = this.requireUser();
    const row: TemplateRow = {
      id: uuid(),
      ownerId: user.id,
      name: input.name,
      createdAt: now(),
      createdBy: user.id,
      lastEditedAt: now(),
      lastEditedBy: user.id,
    };
    this.store.templateRows.push(row);
    this.persist();
    return delay(this.assembleTemplate(row));
  }

  async updateSessionTemplate(id: Uuid, patch: Partial<{ name: string }>): Promise<SessionTemplate> {
    const user = this.requireUser();
    const row = this.findTemplateRowOrThrow(id);
    if (!this.canAccess(row.ownerId, 'template', id, true)) throw new ApiError('Forbidden', 403);
    Object.assign(row, patch, { lastEditedAt: now(), lastEditedBy: user.id });
    this.persist();
    return delay(this.assembleTemplate(row));
  }

  async deleteSessionTemplate(id: Uuid): Promise<void> {
    const row = this.findTemplateRowOrThrow(id);
    if (!this.canAccess(row.ownerId, 'template', id, true)) throw new ApiError('Forbidden', 403);
    this.store.templateRows = this.store.templateRows.filter((t) => t.id !== id);
    this.store.loggedExerciseRows = this.store.loggedExerciseRows.filter((le) => le.templateId !== id);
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
            s.ownerId === user.id ||
            this.store.collaboratorRows.some(
              (c) => c.resourceType === 'session' && c.resourceId === s.id && c.userId === user.id
            )
        )
        .map((s) => this.assembleSession(s))
    );
  }

  async getSession(id: Uuid): Promise<WorkoutSession> {
    const row = this.findSessionRowOrThrow(id);
    if (!this.canAccess(row.ownerId, 'session', id, false)) throw new ApiError('Forbidden', 403);
    return delay(this.assembleSession(row));
  }

  async createSession(input: CreateSessionInput): Promise<WorkoutSession> {
    const user = this.requireUser();
    const row: SessionRow = {
      id: uuid(),
      ownerId: user.id,
      templateId: input.templateId ?? null,
      startedAt: now(),
      completedAt: null,
      createdBy: user.id,
      lastEditedAt: now(),
      lastEditedBy: user.id,
    };
    this.store.sessionRows.push(row);

    if (input.templateId) {
      const templateExercises = this.store.loggedExerciseRows.filter((le) => le.templateId === input.templateId);
      for (const te of templateExercises) {
        const newLoggedExerciseId = uuid();
        this.store.loggedExerciseRows.push({
          id: newLoggedExerciseId,
          sessionId: row.id,
          templateId: null,
          exerciseId: te.exerciseId,
          position: te.position,
        });
        // planned sets on the template carry over as unlogged placeholders
        const templateSets = this.store.setRows.filter((s) => s.loggedExerciseId === te.id);
        for (const ts of templateSets) {
          this.store.setRows.push({ ...ts, id: uuid(), loggedExerciseId: newLoggedExerciseId, loggedAt: undefined, loggedBy: undefined });
        }
      }
    }

    this.persist();
    return delay(this.assembleSession(row));
  }

  async updateSession(id: Uuid, patch: UpdateSessionInput): Promise<WorkoutSession> {
    const user = this.requireUser();
    const row = this.findSessionRowOrThrow(id);
    if (!this.canAccess(row.ownerId, 'session', id, true)) throw new ApiError('Forbidden', 403);
    Object.assign(row, patch, { lastEditedAt: now(), lastEditedBy: user.id });
    this.persist();
    return delay(this.assembleSession(row));
  }

  async completeSession(id: Uuid): Promise<WorkoutSession> {
    const user = this.requireUser();
    const row = this.findSessionRowOrThrow(id);
    if (!this.canAccess(row.ownerId, 'session', id, true)) throw new ApiError('Forbidden', 403);
    row.completedAt = now();
    row.lastEditedAt = now();
    row.lastEditedBy = user.id;
    this.persist();
    return delay(this.assembleSession(row));
  }

  async deleteSession(id: Uuid): Promise<void> {
    const row = this.findSessionRowOrThrow(id);
    if (!this.canAccess(row.ownerId, 'session', id, true)) throw new ApiError('Forbidden', 403);
    this.store.sessionRows = this.store.sessionRows.filter((s) => s.id !== id);
    this.store.loggedExerciseRows = this.store.loggedExerciseRows.filter((le) => le.sessionId !== id);
    this.persist();
    return delay(undefined);
  }

  // --- logged exercises ---

  async addLoggedExercise(parent: CollaboratorResource, exerciseId: Uuid): Promise<LoggedExercise> {
    this.requireUser();
    const siblings = this.store.loggedExerciseRows.filter((le) =>
      parent.type === 'session' ? le.sessionId === parent.id : le.templateId === parent.id
    );
    const row: LoggedExerciseRow = {
      id: uuid(),
      sessionId: parent.type === 'session' ? parent.id : null,
      templateId: parent.type === 'template' ? parent.id : null,
      exerciseId,
      position: siblings.length,
    };
    this.store.loggedExerciseRows.push(row);
    this.persist();
    return delay(this.assembleLoggedExercise(row));
  }

  async removeLoggedExercise(loggedExerciseId: Uuid): Promise<void> {
    this.requireUser();
    this.store.loggedExerciseRows = this.store.loggedExerciseRows.filter((le) => le.id !== loggedExerciseId);
    this.store.setRows = this.store.setRows.filter((s) => s.loggedExerciseId !== loggedExerciseId);
    this.persist();
    return delay(undefined);
  }

  // --- sets ---

  async addSet(loggedExerciseId: Uuid, input: CreateSetInput): Promise<ExerciseSet> {
    const user = this.requireUser();
    this.findLoggedExerciseRowOrThrow(loggedExerciseId);
    const siblings = this.store.setRows.filter((s) => s.loggedExerciseId === loggedExerciseId);
    const set: ExerciseSet = {
      id: uuid(),
      loggedExerciseId,
      position: siblings.length,
      loggedAt: input.loggedAt,
      loggedBy: user.id,
      performedBy: input.performedBy ?? user.id,
      weightKg: input.weightKg,
      weightDisplayUnit: input.weightDisplayUnit,
      reps: input.reps,
      durationSeconds: input.durationSeconds,
      durationDisplayUnit: input.durationDisplayUnit,
      notes: input.notes,
    };
    this.store.setRows.push(set);
    this.persist();
    return delay(set);
  }

  async updateSet(setId: Uuid, patch: UpdateSetInput): Promise<ExerciseSet> {
    this.requireUser();
    const set = this.store.setRows.find((s) => s.id === setId);
    if (!set) throw new ApiError(`Set ${setId} not found`, 404);
    Object.assign(set, patch);
    this.persist();
    return delay(set);
  }

  async deleteSet(setId: Uuid): Promise<void> {
    this.requireUser();
    this.store.setRows = this.store.setRows.filter((s) => s.id !== setId);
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
      userId: invitedUser.id,
      role: input.role,
      invitedAt: now(),
    };
    this.store.collaboratorRows = this.store.collaboratorRows.filter(
      (c) => !(c.resourceType === resource.type && c.resourceId === resource.id && c.userId === invitedUser.id)
    );
    this.store.collaboratorRows.push(row);
    this.persist();
    return delay({ userId: invitedUser.id, displayName: invitedUser.displayName, role: input.role, invitedAt: row.invitedAt });
  }

  async updateCollaboratorRole(resource: CollaboratorResource, userId: Uuid, role: CollaboratorRole): Promise<Collaborator> {
    this.requireUser();
    const row = this.store.collaboratorRows.find(
      (c) => c.resourceType === resource.type && c.resourceId === resource.id && c.userId === userId
    );
    if (!row) throw new ApiError('Collaborator not found', 404);
    row.role = role;
    this.persist();
    const u = this.store.users.find((u) => u.id === userId)!;
    return delay({ userId, displayName: u.displayName, role, invitedAt: row.invitedAt });
  }

  async removeCollaborator(resource: CollaboratorResource, userId: Uuid): Promise<void> {
    this.requireUser();
    this.store.collaboratorRows = this.store.collaboratorRows.filter(
      (c) => !(c.resourceType === resource.type && c.resourceId === resource.id && c.userId === userId)
    );
    this.persist();
    return delay(undefined);
  }
}
