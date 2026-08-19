import { Uuid } from './types';

// Client-side view state. In the old app this routing state (activeSessionUrl,
// editingDocUrl, editingExerciseName) lived inside the synced GymLog document -
// a side effect of everything being CRDT state. It's purely local UI state now.
export type AppView = 'dashboard' | 'live' | 'analysis' | 'more';

// Session editing no longer lives here - it's owned by the 'live' AppView
// (see LiveView.tsx) so it stops being tangled up with Dashboard's own
// routing, and so a bottom tab can jump straight to it.
export type MainRoute =
  | { type: 'dashboard' }
  | { type: 'template-editor'; template_id: Uuid }
  | { type: 'exercise-editor'; exercise_id: Uuid };
