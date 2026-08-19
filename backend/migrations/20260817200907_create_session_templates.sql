CREATE TABLE session_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'strength' CHECK (kind IN ('strength', 'cardio')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by UUID NOT NULL REFERENCES users(id),
    last_edited_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_edited_by UUID NOT NULL REFERENCES users(id)
);

CREATE INDEX session_templates_owner_id_idx ON session_templates (owner_id);
