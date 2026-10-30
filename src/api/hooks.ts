// React Query hooks - the replacement for useDocument/repo.find/repo.create.
// Reads are useQuery; writes are useMutation. The hot editing paths
// (updateSet, in particular) patch the cache optimistically in onMutate so
// editing a set still feels instant instead of waiting on a round trip -
// see DESIGN.md "Frontend changes".

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from './index';
import {
  RegisterInput,
  LoginInput,
  ExerciseInput,
  CreateSessionInput,
  UpdateSessionInput,
  CreateSetInput,
  UpdateSetInput,
  AddCollaboratorInput,
  HeartRateSampleInput,
} from './client';
import {
  Uuid,
  Exercise,
  ExerciseSet,
  WorkoutSession,
  SessionTemplate,
  SessionKind,
  CollaboratorRole,
  CollaboratorResource,
} from '../types';

export const queryKeys = {
  me: ['me'] as const,
  exercises: ['exercises'] as const,
  sessionTemplates: ['sessionTemplates'] as const,
  sessionTemplate: (id: Uuid) => ['sessionTemplates', id] as const,
  sessions: ['sessions'] as const,
  session: (id: Uuid) => ['sessions', id] as const,
  collaborators: (resource: CollaboratorResource) => ['collaborators', resource.type, resource.id] as const,
  heartRateSamples: (session_id: Uuid) => ['heartRateSamples', session_id] as const,
};

// --- auth ---

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: () => apiClient.me() });
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => apiClient.login(input),
    onSuccess: (user) => queryClient.setQueryData(queryKeys.me, user),
  });
}

export function useRegister() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RegisterInput) => apiClient.register(input),
    onSuccess: (user) => queryClient.setQueryData(queryKeys.me, user),
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.logout(),
    onSuccess: () => {
      queryClient.setQueryData(queryKeys.me, null);
      queryClient.clear();
    },
  });
}

// --- exercise library ---

export function useExercises() {
  return useQuery({ queryKey: queryKeys.exercises, queryFn: () => apiClient.listExercises() });
}

export function useCreateExercise() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ExerciseInput) => apiClient.createExercise(input),
    onSuccess: (exercise) => {
      queryClient.setQueryData<Exercise[]>(queryKeys.exercises, (prev) => [...(prev ?? []), exercise]);
    },
  });
}

export function useUpdateExercise() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: Uuid; patch: Partial<ExerciseInput> }) => apiClient.updateExercise(id, patch),
    onSuccess: (exercise) => {
      queryClient.setQueryData<Exercise[]>(queryKeys.exercises, (prev) =>
        (prev ?? []).map((e) => (e.id === exercise.id ? exercise : e))
      );
    },
  });
}

export function useDeleteExercise() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => apiClient.deleteExercise(id),
    onSuccess: (_void, id) => {
      queryClient.setQueryData<Exercise[]>(queryKeys.exercises, (prev) => (prev ?? []).filter((e) => e.id !== id));
    },
  });
}

export function useMergeExercise() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, into_id }: { id: Uuid; into_id: Uuid }) => apiClient.mergeExercise(id, into_id),
    onSuccess: (merged, { id }) => {
      queryClient.setQueryData<Exercise[]>(queryKeys.exercises, (prev) =>
        (prev ?? []).filter((e) => e.id !== id).map((e) => (e.id === merged.id ? merged : e))
      );
      // Every logged_exercises row that pointed at the now-deleted source
      // got repointed server-side - any already-fetched session/template
      // still has the old exercise_id cached, so refetch rather than patch.
      queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
      queryClient.invalidateQueries({ queryKey: queryKeys.sessionTemplates });
    },
  });
}

// --- session templates ---

export function useSessionTemplates() {
  return useQuery({ queryKey: queryKeys.sessionTemplates, queryFn: () => apiClient.listSessionTemplates() });
}

export function useSessionTemplate(id: Uuid | undefined) {
  return useQuery({
    queryKey: queryKeys.sessionTemplate(id ?? ''),
    queryFn: () => apiClient.getSessionTemplate(id as Uuid),
    enabled: id !== undefined,
  });
}

export function useCreateSessionTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; kind?: SessionKind }) => apiClient.createSessionTemplate(input),
    onSuccess: (template) => {
      queryClient.setQueryData(queryKeys.sessionTemplate(template.id), template);
      queryClient.invalidateQueries({ queryKey: queryKeys.sessionTemplates });
    },
  });
}

export function useUpdateSessionTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: Uuid; patch: Partial<{ name: string; kind: SessionKind }> }) =>
      apiClient.updateSessionTemplate(id, patch),
    onSuccess: (template) => {
      queryClient.setQueryData(queryKeys.sessionTemplate(template.id), template);
      queryClient.invalidateQueries({ queryKey: queryKeys.sessionTemplates });
    },
  });
}

export function useDeleteSessionTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => apiClient.deleteSessionTemplate(id),
    onSuccess: (_void, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.sessionTemplate(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.sessionTemplates });
    },
  });
}

// --- sessions ---

export function useSessions() {
  return useQuery({ queryKey: queryKeys.sessions, queryFn: () => apiClient.listSessions() });
}

export function useSession(id: Uuid | undefined) {
  return useQuery({
    queryKey: queryKeys.session(id ?? ''),
    queryFn: () => apiClient.getSession(id as Uuid),
    enabled: id !== undefined,
  });
}

export function useCreateSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateSessionInput) => apiClient.createSession(input),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.session(session.id), session);
      queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
    },
  });
}

export function useUpdateSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: Uuid; patch: UpdateSessionInput }) => apiClient.updateSession(id, patch),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.session(session.id), session);
      queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
    },
  });
}

export function useCompleteSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => apiClient.completeSession(id),
    onSuccess: (session) => {
      queryClient.setQueryData(queryKeys.session(session.id), session);
      queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
    },
  });
}

export function useDeleteSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => apiClient.deleteSession(id),
    onSuccess: (_void, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.session(id) });
      queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
    },
  });
}

// --- logged exercises ---

export function useAddLoggedExercise() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ parent, exercise_id }: { parent: CollaboratorResource; exercise_id: Uuid }) =>
      apiClient.addLoggedExercise(parent, exercise_id),
    onSuccess: (_loggedExercise, { parent }) => {
      invalidateParent(queryClient, parent);
    },
  });
}

export function useRemoveLoggedExercise() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ logged_exercise_id, parent }: { logged_exercise_id: Uuid; parent: CollaboratorResource }) =>
      apiClient.removeLoggedExercise(parent, logged_exercise_id),
    onSuccess: (_void, { parent }) => {
      invalidateParent(queryClient, parent);
    },
  });
}

function invalidateParent(queryClient: ReturnType<typeof useQueryClient>, parent: CollaboratorResource) {
  if (parent.type === 'session') {
    queryClient.invalidateQueries({ queryKey: queryKeys.session(parent.id) });
  } else {
    queryClient.invalidateQueries({ queryKey: queryKeys.sessionTemplate(parent.id) });
  }
}

// --- sets ---
//
// Optimistic updates live here because sets are the highest-frequency edit
// in the app (every rep/weight change). Callers pass the owning session or
// template id so we know which cache entry to patch.

function patchSetInParent<T extends WorkoutSession | SessionTemplate>(
  parent: T,
  set_id: Uuid,
  patch: Partial<UpdateSetInput>
): T {
  return {
    ...parent,
    exercises: parent.exercises.map((le) => ({
      ...le,
      sets: le.sets.map((s) => (s.id === set_id ? { ...s, ...patch } : s)),
    })),
  };
}

export function useUpdateSet(parent: CollaboratorResource) {
  const queryClient = useQueryClient();
  const queryKey = parent.type === 'session' ? queryKeys.session(parent.id) : queryKeys.sessionTemplate(parent.id);

  return useMutation({
    mutationFn: ({ set_id, logged_exercise_id, patch }: { set_id: Uuid; logged_exercise_id: Uuid; patch: UpdateSetInput }) =>
      apiClient.updateSet(parent, logged_exercise_id, set_id, patch),
    onMutate: async ({ set_id, patch }) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<WorkoutSession | SessionTemplate>(queryKey);
      if (previous) {
        queryClient.setQueryData(queryKey, patchSetInParent(previous, set_id, patch));
      }
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey });
    },
  });
}

export function useAddSet(parent: CollaboratorResource) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ logged_exercise_id, input }: { logged_exercise_id: Uuid; input: CreateSetInput }) =>
      apiClient.addSet(parent, logged_exercise_id, input),
    onSuccess: () => invalidateParent(queryClient, parent),
  });
}

export function useDeleteSet(parent: CollaboratorResource) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (set: ExerciseSet) => apiClient.deleteSet(parent, set.logged_exercise_id, set.id),
    onSuccess: () => invalidateParent(queryClient, parent),
  });
}

// --- collaborators ---

export function useCollaborators(resource: CollaboratorResource) {
  return useQuery({ queryKey: queryKeys.collaborators(resource), queryFn: () => apiClient.listCollaborators(resource) });
}

export function useAddCollaborator(resource: CollaboratorResource) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AddCollaboratorInput) => apiClient.addCollaborator(resource, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.collaborators(resource) }),
  });
}

export function useUpdateCollaboratorRole(resource: CollaboratorResource) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ user_id, role }: { user_id: Uuid; role: CollaboratorRole }) =>
      apiClient.updateCollaboratorRole(resource, user_id, role),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.collaborators(resource) }),
  });
}

export function useRemoveCollaborator(resource: CollaboratorResource) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (user_id: Uuid) => apiClient.removeCollaborator(resource, user_id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.collaborators(resource) }),
  });
}

// --- heart rate samples ---

// Polls rather than pushing - the live BLE readout (HeartRateMonitor's own
// `bpm` state) already covers "what's my heart rate right now"; this is for
// the chart's trend/history view, where a few seconds of lag behind the
// last flush (see FLUSH_INTERVAL_MS in HeartRateMonitor.tsx) is fine and a
// live socket would be a lot of machinery for no real benefit.
export function useHeartRateSamples(session_id: Uuid, live: boolean = true) {
  return useQuery({
    queryKey: queryKeys.heartRateSamples(session_id),
    queryFn: () => apiClient.listHeartRateSamples(session_id),
    refetchInterval: live ? 10_000 : false,
  });
}

export function useAddHeartRateSamples(session_id: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (samples: HeartRateSampleInput[]) => apiClient.addHeartRateSamples(session_id, samples),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.heartRateSamples(session_id) }),
  });
}
