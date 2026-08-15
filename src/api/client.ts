// The seam between the frontend and the backend. `MockApiClient` (mockClient.ts)
// implements this against an in-memory store so frontend work can proceed
// before the axum/sqlx API exists (see DESIGN.md "Cross-session dependency").
// Once the real API lands, a `RestApiClient` implementing the same interface
// replaces the mock in `src/api/index.ts` - no call site elsewhere changes.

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

export interface RegisterInput {
  email: string;
  password: string;
  displayName: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface ExerciseInput {
  name: string;
  aliases: string[];
  notes: string;
  tags: string[];
}

export interface CreateSessionInput {
  templateId?: Uuid | null;
}

export interface UpdateSessionInput {
  startedAt?: string;
}

export interface CreateSetInput {
  loggedAt?: string;
  performedBy?: Uuid;
  weightKg?: number;
  weightDisplayUnit?: string;
  reps?: number;
  durationSeconds?: number;
  durationDisplayUnit?: string;
  notes?: string;
}

export type UpdateSetInput = Partial<CreateSetInput>;

export interface AddCollaboratorInput {
  email: string;
  role: CollaboratorRole;
}

export interface ApiClient {
  // auth
  register(input: RegisterInput): Promise<User>;
  login(input: LoginInput): Promise<User>;
  logout(): Promise<void>;
  me(): Promise<User | null>;

  // exercise library
  listExercises(): Promise<Exercise[]>;
  createExercise(input: ExerciseInput): Promise<Exercise>;
  updateExercise(id: Uuid, patch: Partial<ExerciseInput>): Promise<Exercise>;
  deleteExercise(id: Uuid): Promise<void>;

  // session templates
  listSessionTemplates(): Promise<SessionTemplate[]>;
  getSessionTemplate(id: Uuid): Promise<SessionTemplate>;
  createSessionTemplate(input: { name: string }): Promise<SessionTemplate>;
  updateSessionTemplate(id: Uuid, patch: Partial<{ name: string }>): Promise<SessionTemplate>;
  deleteSessionTemplate(id: Uuid): Promise<void>;

  // sessions
  listSessions(): Promise<WorkoutSession[]>;
  getSession(id: Uuid): Promise<WorkoutSession>;
  createSession(input: CreateSessionInput): Promise<WorkoutSession>;
  updateSession(id: Uuid, patch: UpdateSessionInput): Promise<WorkoutSession>;
  completeSession(id: Uuid): Promise<WorkoutSession>;
  deleteSession(id: Uuid): Promise<void>;

  // exercises logged within a session/template
  addLoggedExercise(parent: CollaboratorResource, exerciseId: Uuid): Promise<LoggedExercise>;
  removeLoggedExercise(loggedExerciseId: Uuid): Promise<void>;

  // sets
  addSet(loggedExerciseId: Uuid, input: CreateSetInput): Promise<ExerciseSet>;
  updateSet(setId: Uuid, patch: UpdateSetInput): Promise<ExerciseSet>;
  deleteSet(setId: Uuid): Promise<void>;

  // collaborators (resource is a session or a template)
  listCollaborators(resource: CollaboratorResource): Promise<Collaborator[]>;
  addCollaborator(resource: CollaboratorResource, input: AddCollaboratorInput): Promise<Collaborator>;
  updateCollaboratorRole(resource: CollaboratorResource, userId: Uuid, role: CollaboratorRole): Promise<Collaborator>;
  removeCollaborator(resource: CollaboratorResource, userId: Uuid): Promise<void>;
}

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = 'ApiError';
  }
}
