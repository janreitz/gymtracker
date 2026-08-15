// Mirrors the Postgres schema / API surface in DESIGN.md. Replaces the old
// Automerge document types (GymLog, Session, SessionTemplate, Exercise,
// ExerciseSet, ExerciseDocument, ParticipantInfo) from the pre-rewrite
// main.tsx. AutomergeUrl is gone; every resource is identified by a plain
// uuid string.

export type Uuid = string;

export interface User {
  id: Uuid;
  email: string;
  displayName: string;
  createdAt: string;
}

export type CollaboratorRole = 'viewer' | 'editor';

export interface Collaborator {
  userId: Uuid;
  displayName: string;
  role: CollaboratorRole;
  invitedAt: string;
}

// Library entry - replaces the old embedded `ExerciseDocument`.
export interface Exercise {
  id: Uuid;
  ownerId: Uuid;
  name: string;
  aliases: string[];
  notes: string;
  tags: string[];
  createdAt: string;
  createdBy: Uuid;
  lastEditedAt: string;
  lastEditedBy: Uuid;
}

export interface ExerciseSet {
  id: Uuid;
  loggedExerciseId: Uuid;
  position: number;
  loggedAt?: string;
  loggedBy?: Uuid;
  performedBy?: Uuid;
  weightKg?: number;
  weightDisplayUnit?: string; // 'kg' or 'lb'
  reps?: number;
  durationSeconds?: number;
  durationDisplayUnit?: string; // 's', 'm', or 'h'
  notes?: string;
}

// A row in a session/template's exercise list. `exerciseId` points at the
// library entry (name/aliases/tags/notes); `sets` is the logged data for
// this particular occurrence, nested here for API-response convenience
// (not a literal DB column - see `logged_exercises`/`logged_sets` in
// DESIGN.md).
export interface LoggedExercise {
  id: Uuid;
  sessionId: Uuid | null;
  templateId: Uuid | null;
  exerciseId: Uuid;
  position: number;
  sets: ExerciseSet[];
}

export interface WorkoutSession {
  id: Uuid;
  ownerId: Uuid;
  templateId: Uuid | null;
  startedAt: string;
  completedAt: string | null;
  createdBy: Uuid;
  lastEditedAt: string;
  lastEditedBy: Uuid;
  exercises: LoggedExercise[];
  collaborators: Collaborator[];
}

export interface SessionTemplate {
  id: Uuid;
  ownerId: Uuid;
  name: string;
  createdAt: string;
  createdBy: Uuid;
  lastEditedAt: string;
  lastEditedBy: Uuid;
  exercises: LoggedExercise[];
  collaborators: Collaborator[];
}

export type CollaboratorResourceType = 'session' | 'template';

export interface CollaboratorResource {
  type: CollaboratorResourceType;
  id: Uuid;
}
