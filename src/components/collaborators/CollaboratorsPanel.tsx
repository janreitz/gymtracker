import * as React from 'react';
import { CollaboratorResource, CollaboratorRole } from '../../types';
import { useAddCollaborator, useCollaborators, useRemoveCollaborator, useUpdateCollaboratorRole } from '../../api/hooks';
import { ApiError } from '../../api/client';

// New feature - replaces the old "copy the doc URL and hope for the best"
// sharing model with real invited accounts and viewer/editor roles (see
// DESIGN.md "Scope decisions").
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
      setError(err instanceof ApiError ? err.message : 'Failed to add collaborator.');
    }
  };

  return (
    <details className="content-details" open={isOpen} onToggle={(e) => setIsOpen((e.target as HTMLDetailsElement).open)}>
      <summary>👥 {collaborators && collaborators.length > 0 ? `${collaborators.length} shared with` : 'Share'}</summary>
      {isOpen && (
        <div className="content-list">
          {(collaborators ?? []).map((c) => (
            <div key={c.userId} className="list-item list-item--compact">
              <span className="item-title-text">{c.displayName}</span>
              <select
                className="set-input-select"
                value={c.role}
                onChange={(e) => updateRole.mutate({ userId: c.userId, role: e.target.value as CollaboratorRole })}
              >
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
              </select>
              <button className="compact-btn close-btn" title="Remove" onClick={() => removeCollaborator.mutate(c.userId)}>
                ✘
              </button>
            </div>
          ))}

          <form className="form-row" onSubmit={handleInvite}>
            <input
              type="email"
              placeholder="Invite by email..."
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <select className="set-input-select" value={role} onChange={(e) => setRole(e.target.value as CollaboratorRole)}>
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
            </select>
            <button type="submit" className="ok-btn" disabled={addCollaborator.isPending}>
              Invite
            </button>
          </form>
          {error && <div style={{ color: 'red' }}>{error}</div>}
        </div>
      )}
    </details>
  );
}
