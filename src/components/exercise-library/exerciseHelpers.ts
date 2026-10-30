import { Exercise, Uuid } from '../../types';
import { ExerciseInput } from '../../api/client';

// Replaces the old getOrCreateExercise_: reuse a library entry that matches
// by name or alias, otherwise create one. Merging two duplicates after the
// fact (see ExerciseDocumentEditor's rename-onto-an-existing-name prompt)
// doesn't need the old app's document-walking cascade anymore either -
// logged exercises reference a library entry by id now, so a merge is
// just repointing those ids server-side (POST /exercises/:id/merge).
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
