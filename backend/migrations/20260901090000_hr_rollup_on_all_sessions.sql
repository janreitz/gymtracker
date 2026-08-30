-- Avg/max heart rate used to be computed only for cardio sessions (the only
-- ones with a cardio_sessions row), but strength is now the only session
-- kind that ever collects heart rate live - a locked-out cardio never gets
-- samples, and an imported cardio activity's HR is a one-off from the file,
-- not really "collected". Move the rollup onto workout_sessions itself so
-- it applies uniformly to whichever session actually has heart_rate_samples,
-- regardless of kind.
ALTER TABLE workout_sessions ADD COLUMN avg_heart_rate_bpm INTEGER;
ALTER TABLE workout_sessions ADD COLUMN max_heart_rate_bpm INTEGER;

-- Preserve whatever's already been computed for existing cardio sessions -
-- dropping the cardio_sessions columns below would otherwise silently lose
-- it rather than just stop maintaining it going forward.
UPDATE workout_sessions
SET avg_heart_rate_bpm = cardio_sessions.avg_heart_rate_bpm,
    max_heart_rate_bpm = cardio_sessions.max_heart_rate_bpm
FROM cardio_sessions
WHERE cardio_sessions.session_id = workout_sessions.id;

ALTER TABLE cardio_sessions DROP COLUMN avg_heart_rate_bpm;
ALTER TABLE cardio_sessions DROP COLUMN max_heart_rate_bpm;
