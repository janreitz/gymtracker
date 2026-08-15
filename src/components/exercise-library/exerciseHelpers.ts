import { Exercise, Uuid } from '../../types';
import { ExerciseInput } from '../../api/client';

// Replaces the old getOrCreateExercise_: reuse a library entry that matches
// by name or alias, otherwise create one. Renaming/merging exercises after
// the fact (the old app's rename/merge/alias flow) isn't ported - logged
// exercises reference a library entry by id now, so a rename is just
// `updateExercise`, and there's no cross-document cascade to manage anymore.
export async function getOrCreateExerciseId(
  name: string,
  exercises: Exercise[],
  createExercise: (input: ExerciseInput) => Promise<Exercise>
): Promise<Uuid | null> {
  const trimmed = name.trim();
  if (!trimmed) {
    alert('Exercise name cannot be empty.');
    return null;
  }

  const existing = exercises.find((e) => e.name === trimmed || e.aliases.includes(trimmed));
  if (existing) return existing.id;

  const created = await createExercise({ name: trimmed, aliases: [], notes: '', tags: [] });
  return created.id;
}
