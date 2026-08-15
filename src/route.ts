import { Uuid } from './types';

// Client-side view state. In the old app this routing state (activeSessionUrl,
// editingDocUrl, editingExerciseName) lived inside the synced GymLog document -
// a side effect of everything being CRDT state. It's purely local UI state now.
export type AppView = 'main' | 'analysis';

export type MainRoute =
  | { type: 'dashboard' }
  | { type: 'session-editor'; sessionId: Uuid }
  | { type: 'template-editor'; templateId: Uuid }
  | { type: 'exercise-editor'; exerciseId: Uuid };
