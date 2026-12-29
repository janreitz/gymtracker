import { Uuid } from './types';

// Client-side view state. A workout is only ever reached from Home, by
// starting or continuing one or by opening a finished one.
export type AppView = { type: 'home' } | { type: 'workout'; session_id: Uuid } | { type: 'more' };

// Within More.
export type MoreRoute = { type: 'more' } | { type: 'template'; template_id: Uuid } | { type: 'exercise'; exercise_id: Uuid };
