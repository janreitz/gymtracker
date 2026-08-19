CREATE TABLE cardio_sessions (
    session_id UUID PRIMARY KEY REFERENCES workout_sessions(id) ON DELETE CASCADE,
    distance_meters DOUBLE PRECISION,
    avg_heart_rate_bpm INTEGER,
    max_heart_rate_bpm INTEGER,
    calories INTEGER,
    gps_enabled BOOLEAN NOT NULL DEFAULT false
);
