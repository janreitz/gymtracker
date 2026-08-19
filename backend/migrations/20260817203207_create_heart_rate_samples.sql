CREATE TABLE heart_rate_samples (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES workout_sessions(id) ON DELETE CASCADE,
    recorded_at TIMESTAMPTZ NOT NULL,
    bpm INTEGER NOT NULL
);

CREATE INDEX heart_rate_samples_session_id_idx ON heart_rate_samples (session_id);
