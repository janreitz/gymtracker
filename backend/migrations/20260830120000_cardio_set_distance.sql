-- Cardio sessions now reuse logged_exercises/logged_sets (a cardio "exercise"
-- like "Treadmill run" gets sets shaped as duration+distance instead of
-- weight+reps) instead of a single fixed total on cardio_sessions. See
-- DESIGN.md "Cardio sessions".
ALTER TABLE logged_sets ADD COLUMN distance_meters DOUBLE PRECISION;
ALTER TABLE logged_sets ADD COLUMN distance_display_unit TEXT;

-- Redundant with summing logged_sets.distance_meters now - drop rather than
-- keep two sources of truth for a session's distance.
ALTER TABLE cardio_sessions DROP COLUMN distance_meters;
