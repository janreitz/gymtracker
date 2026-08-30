import { Uuid } from './types';

// Client-side view state. In the old app this routing state (activeSessionUrl,
// editingDocUrl, editingExerciseName) lived inside the synced GymLog document -
// a side effect of everything being CRDT state. It's purely local UI state now.
//
// Just three destinations - Dashboard and Analysis used to be separate tabs
// but overlapped enough (Dashboard was "Analysis-lite") that they're one
// 'home' view now (see HomeView.tsx), and 'live' is reached only by
// starting/continuing a session and left only via Done - never a parallel
// nav target, so there's nothing to check mid-session anyway.
export type AppView = 'home' | 'live' | 'more';

// Sub-routing within the 'more' AppView (templates, exercise library).
// Session editing lives in the 'live' AppView instead (see LiveView.tsx),
// and the trimmed Dashboard doesn't drill into anything of its own anymore -
// see MoreView.tsx.
export type MoreRoute =
  | { type: 'more' }
  | { type: 'template-editor'; template_id: Uuid }
  | { type: 'exercise-editor'; exercise_id: Uuid };
