CREATE TABLE logged_sets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    logged_exercise_id UUID NOT NULL REFERENCES logged_exercises(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    logged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    logged_by UUID NOT NULL REFERENCES users(id),
    performed_by UUID NOT NULL REFERENCES users(id),
    weight_kg DOUBLE PRECISION,
    weight_display_unit TEXT,
    reps INTEGER,
    duration_seconds INTEGER,
    duration_display_unit TEXT,
    notes TEXT
);

CREATE INDEX logged_sets_logged_exercise_id_idx ON logged_sets (logged_exercise_id);
