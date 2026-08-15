import { User, Uuid, WorkoutSession } from '../../types';

// Old app resolved names via Session.participants (a live join/leave roster).
// The new model only carries collaborator display names on the session/
// template payload itself, plus whoever's currently logged in - there's no
// "look up any user by id" endpoint (deliberately: that'd leak email/identity
// across accounts). Good enough for attributing sets within a shared session.
export function participantName(session: WorkoutSession, userId: Uuid | undefined, currentUser: User | null): string {
  if (!userId) return 'Unknown User';
  if (currentUser && userId === currentUser.id) return currentUser.displayName;
  const collaborator = session.collaborators.find((c) => c.userId === userId);
  return collaborator?.displayName ?? 'Unknown User';
}
