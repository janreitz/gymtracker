import { User, Uuid, WorkoutSession } from '../../types';

// Old app resolved names via Session.participants (a live join/leave roster).
// The new model only carries collaborator display names on the session/
// template payload itself, plus whoever's currently logged in - there's no
// "look up any user by id" endpoint (deliberately: that'd leak email/identity
// across accounts). Good enough for attributing sets within a shared session.
export function participantName(session: WorkoutSession, user_id: Uuid | undefined, currentUser: User | null): string {
  if (!user_id) return 'Unknown User';
  if (currentUser && user_id === currentUser.id) return currentUser.display_name;
  const collaborator = session.collaborators.find((c) => c.user_id === user_id);
  return collaborator?.display_name ?? 'Unknown User';
}
