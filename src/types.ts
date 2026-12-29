// Mirrors the Postgres schema / API surface in DESIGN.md. Replaces the old
// Automerge document types (GymLog, Session, SessionTemplate, Exercise,
// ExerciseSet, ExerciseDocument, ParticipantInfo) from the pre-rewrite
// main.tsx. AutomergeUrl is gone; every resource is identified by a plain
// uuid string.

export type Uuid = string;

export interface User {
  id: Uuid;
  email: string;
  display_name: string;
  created_at: string;
}

export type CollaboratorRole = 'viewer' | 'editor';

export interface Collaborator {
  user_id: Uuid;
  display_name: string;
  role: CollaboratorRole;
  invited_at: string;
}

// Which set fields are relevant for this exercise - distinct from
// SessionKind below (that's about the session/TCX-import, this is about
// which numbers a set has, see fieldsFor). 'mixed' (the default for a new
// exercise) shows every field - it's an explicit choice rather than a
// null placeholder, so it stays a one-tap revert in the exercise library
// (see ExerciseDocumentEditor.tsx) instead of a one-way inference.
export type ExerciseKind = 'strength' | 'cardio' | 'mixed';

// Library entry - replaces the old embedded `ExerciseDocument`.
export interface Exercise {
  id: Uuid;
  owner_id: Uuid;
  name: string;
  aliases: string[];
  notes: string;
  tags: string[];
  kind: ExerciseKind;
  created_at: string;
  created_by: Uuid;
  last_edited_at: string;
  last_edited_by: Uuid;
}

export interface ExerciseSet {
  id: Uuid;
  logged_exercise_id: Uuid;
  position: number;
  logged_at?: string;
  logged_by?: Uuid;
  performed_by?: Uuid;
  weight_kg?: number;
  weight_display_unit?: string; // 'kg' or 'lb'
  reps?: number;
  duration_seconds?: number;
  duration_display_unit?: string; // 's', 'm', or 'h'
  distance_meters?: number;
  distance_display_unit?: string; // 'm', 'km', or 'mi'
  notes?: string;
}

// A row in a session/template's exercise list. `exercise_id` points at the
// library entry (name/aliases/tags/notes); `sets` is the logged data for
// this particular occurrence, nested here for API-response convenience
// (not a literal DB column - see `logged_exercises`/`logged_sets` in
// DESIGN.md).
export interface LoggedExercise {
  id: Uuid;
  session_id: Uuid | null;
  template_id: Uuid | null;
  exercise_id: Uuid;
  position: number;
  sets: ExerciseSet[];
}

export type SessionKind = 'strength' | 'cardio';

export interface WorkoutSession {
  id: Uuid;
  owner_id: Uuid;
  template_id: Uuid | null;
  kind: SessionKind;
  started_at: string;
  completed_at: string | null;
  // Rolled up from heart_rate_samples when the session completes (any
  // kind - not cardio-specific, see DESIGN.md "Cardio sessions"). Absent
  // for an in-progress session, or a completed one with no HR data at all.
  avg_heart_rate_bpm?: number;
  max_heart_rate_bpm?: number;
  created_by: Uuid;
  last_edited_at: string;
  last_edited_by: Uuid;
  exercises: LoggedExercise[];
  collaborators: Collaborator[];
}

export interface SessionTemplate {
  id: Uuid;
  owner_id: Uuid;
  name: string;
  kind: SessionKind;
  created_at: string;
  created_by: Uuid;
  last_edited_at: string;
  last_edited_by: Uuid;
  exercises: LoggedExercise[];
  collaborators: Collaborator[];
}

// A single BLE heart rate reading captured during a session. Not tied to
// cardio-kind sessions - the backend accepts these for any session.
export interface HeartRateSample {
  id: Uuid;
  session_id: Uuid;
  recorded_at: string;
  bpm: number;
}

// A single GPS fix captured during a cardio session - live (a future
// on-device tracker) or, currently, imported wholesale from an activity
// file (see ImportCardioActivityControl.tsx). Cardio-only, unlike heart
// rate samples: gps_points FKs to workout_sessions but the backend's
// require_cardio_session_access gate on it treats non-cardio sessions as
// not found.
export interface GpsPoint {
  id: Uuid;
  session_id: Uuid;
  recorded_at: string;
  latitude: number;
  longitude: number;
  elevation_meters?: number;
  accuracy_meters?: number;
}

export type CollaboratorResourceType = 'session' | 'template';

export interface CollaboratorResource {
  type: CollaboratorResourceType;
  id: Uuid;
}
