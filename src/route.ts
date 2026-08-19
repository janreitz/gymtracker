import { Uuid } from './types';

// Client-side view state. In the old app this routing state (activeSessionUrl,
// editingDocUrl, editingExerciseName) lived inside the synced GymLog document -
// a side effect of everything being CRDT state. It's purely local UI state now.
export type AppView = 'main' | 'analysis';

export type MainRoute =
  | { type: 'dashboard' }
  | { type: 'session-editor'; session_id: Uuid }
  | { type: 'template-editor'; template_id: Uuid }
  | { type: 'exercise-editor'; exercise_id: Uuid };
