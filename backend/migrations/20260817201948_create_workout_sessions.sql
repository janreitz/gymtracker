CREATE TABLE workout_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    template_id UUID REFERENCES session_templates(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'strength' CHECK (kind IN ('strength', 'cardio')),
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ,
    created_by UUID NOT NULL REFERENCES users(id),
    last_edited_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_edited_by UUID NOT NULL REFERENCES users(id)
);

CREATE INDEX workout_sessions_owner_id_idx ON workout_sessions (owner_id);
