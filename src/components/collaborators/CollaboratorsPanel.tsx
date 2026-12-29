import * as React from 'react';
import { CollaboratorResource, CollaboratorRole } from '../../types';
import { useAddCollaborator, useCollaborators, useRemoveCollaborator, useUpdateCollaboratorRole } from '../../api/hooks';
import { ApiError } from '../../api/client';
import { Cross } from '../../workout/icons';

// Sharing a workout or template with another account, to look at or to edit.
export function CollaboratorsPanel({ resource }: { resource: CollaboratorResource }) {
  const { data: collaborators } = useCollaborators(resource);
  const addCollaborator = useAddCollaborator(resource);
  const updateRole = useUpdateCollaboratorRole(resource);
  const removeCollaborator = useRemoveCollaborator(resource);

  const [isOpen, setIsOpen] = React.useState(false);
  const [email, setEmail] = React.useState('');
  const [role, setRole] = React.useState<CollaboratorRole>('viewer');
  const [error, setError] = React.useState<string | null>(null);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await addCollaborator.mutateAsync({ email: email.trim(), role });
      setEmail('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t work, please try again.');
    }
  };

  const names = (collaborators ?? []).map((c) => c.display_name).join(', ');

  return (
    <div className="sharing">
      <button type="button" className="detail-row" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
        <span>{names ? 'Shared with' : 'Share'}</span>
        <span className="aside cut">{names}</span>
      </button>
      {isOpen && (
        <div className="card sharing-card">
          {(collaborators ?? []).map((c) => (
            <div key={c.user_id} className="sharing-person">
              <span className="cut">{c.display_name}</span>
              <select aria-label="Access" value={c.role} onChange={(e) => updateRole.mutate({ user_id: c.user_id, role: e.target.value as CollaboratorRole })}>
                <option value="viewer">Can view</option>
                <option value="editor">Can edit</option>
              </select>
              <button type="button" className="icon-button" aria-label={`Stop sharing with ${c.display_name}`} onClick={() => removeCollaborator.mutate(c.user_id)}>
                <Cross />
              </button>
            </div>
          ))}
          <form className="stack" onSubmit={handleInvite}>
            <input className="line-input" type="email" aria-label="Email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <div className="button-row">
              <select aria-label="Access" value={role} onChange={(e) => setRole(e.target.value as CollaboratorRole)}>
                <option value="viewer">Can view</option>
                <option value="editor">Can edit</option>
              </select>
              <button type="submit" className="btn btn-ink" disabled={addCollaborator.isPending}>
                Invite
              </button>
            </div>
          </form>
          {error && <p className="error-text">{error}</p>}
        </div>
      )}
    </div>
  );
}
