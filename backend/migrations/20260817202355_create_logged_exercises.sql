CREATE TABLE logged_exercises (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID REFERENCES workout_sessions(id) ON DELETE CASCADE,
    template_id UUID REFERENCES session_templates(id) ON DELETE CASCADE,
    exercise_id UUID NOT NULL REFERENCES exercises(id),
    position INTEGER NOT NULL,
    CHECK ((session_id IS NOT NULL) != (template_id IS NOT NULL))
);

CREATE INDEX logged_exercises_session_id_idx ON logged_exercises (session_id);
CREATE INDEX logged_exercises_template_id_idx ON logged_exercises (template_id);
