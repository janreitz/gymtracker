CREATE TABLE exercises (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    aliases TEXT[] NOT NULL DEFAULT '{}',
    notes TEXT,
    tags TEXT[] NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by UUID NOT NULL REFERENCES users(id),
    last_edited_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_edited_by UUID NOT NULL REFERENCES users(id)
);

CREATE INDEX exercises_owner_id_idx ON exercises (owner_id);
