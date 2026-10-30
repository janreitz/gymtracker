// The seam between the frontend and the backend. `RestApiClient`
// (restClient.ts) is the only implementation, talking to the real axum/sqlx
// backend. This interface was originally built to also bridge to an
// in-memory `MockApiClient` while the frontend rewrite proceeded ahead of
// the backend existing (see DESIGN.md "Cross-session dependency") - that
// stand-in is gone now that the real backend has existed for a long time.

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

export interface RegisterInput {
  email: string;
  password: string;
  display_name: string;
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
  kind?: ExerciseKind;
}

export interface CreateSessionInput {
  template_id?: Uuid | null;
  kind?: SessionKind;
}

export interface UpdateSessionInput {
  started_at?: string;
  // Settable directly (rather than only via completeSession, which always
  // uses now()) so backdated data - e.g. the legacy-backup importer - can
  // set a session's completion time instead of every import landing on the
  // import timestamp.
  completed_at?: string;
}

export interface CreateSetInput {
  logged_at?: string;
  performed_by?: Uuid;
  weight_kg?: number;
  weight_display_unit?: string;
  reps?: number;
  duration_seconds?: number;
  duration_display_unit?: string;
  distance_meters?: number;
  distance_display_unit?: string;
  notes?: string;
}

export type UpdateSetInput = Partial<CreateSetInput>;

export interface AddCollaboratorInput {
  email: string;
  role: CollaboratorRole;
}

export interface HeartRateSampleInput {
  recorded_at: string;
  bpm: number;
}

export interface GpsPointInput {
  recorded_at: string;
  latitude: number;
  longitude: number;
  elevation_meters?: number;
  accuracy_meters?: number;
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
  // Merges `id` into `into_id`: repoints every logged set at the survivor,
  // folds `id`'s name/aliases into its aliases, and deletes `id`. Returns
  // the surviving (into_id) exercise.
  mergeExercise(id: Uuid, into_id: Uuid): Promise<Exercise>;

  // session templates
  listSessionTemplates(): Promise<SessionTemplate[]>;
  getSessionTemplate(id: Uuid): Promise<SessionTemplate>;
  createSessionTemplate(input: { name: string; kind?: SessionKind }): Promise<SessionTemplate>;
  updateSessionTemplate(id: Uuid, patch: Partial<{ name: string; kind: SessionKind }>): Promise<SessionTemplate>;
  deleteSessionTemplate(id: Uuid): Promise<void>;

  // sessions
  listSessions(): Promise<WorkoutSession[]>;
  getSession(id: Uuid): Promise<WorkoutSession>;
  createSession(input: CreateSessionInput): Promise<WorkoutSession>;
  updateSession(id: Uuid, patch: UpdateSessionInput): Promise<WorkoutSession>;
  completeSession(id: Uuid): Promise<WorkoutSession>;
  deleteSession(id: Uuid): Promise<void>;

  // exercises logged within a session/template
  addLoggedExercise(parent: CollaboratorResource, exercise_id: Uuid): Promise<LoggedExercise>;
  removeLoggedExercise(parent: CollaboratorResource, logged_exercise_id: Uuid): Promise<void>;

  // sets - path-scoped under their logged exercise (and its session/template)
  // on the real backend, not just a flat id, so both ids travel together.
  addSet(parent: CollaboratorResource, logged_exercise_id: Uuid, input: CreateSetInput): Promise<ExerciseSet>;
  updateSet(parent: CollaboratorResource, logged_exercise_id: Uuid, set_id: Uuid, patch: UpdateSetInput): Promise<ExerciseSet>;
  deleteSet(parent: CollaboratorResource, logged_exercise_id: Uuid, set_id: Uuid): Promise<void>;

  // collaborators (resource is a session or a template)
  listCollaborators(resource: CollaboratorResource): Promise<Collaborator[]>;
  addCollaborator(resource: CollaboratorResource, input: AddCollaboratorInput): Promise<Collaborator>;
  updateCollaboratorRole(resource: CollaboratorResource, user_id: Uuid, role: CollaboratorRole): Promise<Collaborator>;
  removeCollaborator(resource: CollaboratorResource, user_id: Uuid): Promise<void>;

  // heart rate samples captured via BLE during a session (any session kind)
  listHeartRateSamples(session_id: Uuid): Promise<HeartRateSample[]>;
  addHeartRateSamples(session_id: Uuid, samples: HeartRateSampleInput[]): Promise<HeartRateSample[]>;

  // GPS points captured during a cardio session
  listGpsPoints(session_id: Uuid): Promise<GpsPoint[]>;
  addGpsPoints(session_id: Uuid, points: GpsPointInput[]): Promise<GpsPoint[]>;
}

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = 'ApiError';
  }
}
