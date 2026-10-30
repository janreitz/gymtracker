-- Field-style classification for the exercise library, separate from
-- workout_sessions.kind (which is about the session/TCX-import, not which
-- set fields are relevant). 'mixed' is an explicit choice, not a NULL
-- placeholder - that's what makes it revertible via a plain PATCH (no
-- COALESCE-can't-clear-to-null problem): a brand new exercise defaults to
-- it, the set editor shows every field for it, and it's inferred away to
-- 'strength'/'cardio' from the first logged set (see SetEditor.tsx) or
-- set/reset explicitly in the exercise library.
ALTER TABLE exercises
    ADD COLUMN kind TEXT NOT NULL DEFAULT 'mixed' CHECK (kind IN ('strength', 'cardio', 'mixed'));
