// React Query hooks - the replacement for useDocument/repo.find/repo.create.
// Reads are useQuery; writes are useMutation. The hot editing paths
// (updateSet, in particular) patch the cache optimistically in onMutate so
// editing a set still feels instant instead of waiting on a round trip -
// see DESIGN.md "Frontend changes".

import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
  LoggedExercise,
  WorkoutSession,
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

// Loading every session takes a request per session and per logged exercise
// (about 800 for 150 sessions), so the list isn't reloaded for each change:
// what this device changes is patched into it (putSession/patchSession), and
// a reload every few minutes picks up the rest.
const SESSIONS_FRESH_MS = 5 * 60_000;

export function useSessions() {
  return useQuery({ queryKey: queryKeys.sessions, queryFn: () => apiClient.listSessions(), staleTime: SESSIONS_FRESH_MS });
}

export function putSession(queryClient: QueryClient, session: WorkoutSession) {
  queryClient.setQueryData(queryKeys.session(session.id), session);
  putInList(queryClient, session);
}

function putInList(queryClient: QueryClient, session: WorkoutSession) {
  queryClient.setQueryData<WorkoutSession[]>(queryKeys.sessions, (list) =>
    list && (list.some((s) => s.id === session.id) ? list.map((s) => (s.id === session.id ? session : s)) : [...list, session])
  );
}

export function dropSession(queryClient: QueryClient, id: Uuid) {
  queryClient.setQueryData<WorkoutSession[]>(queryKeys.sessions, (list) => list?.filter((s) => s.id !== id));
}

export function patchSession(queryClient: QueryClient, id: Uuid, patch: (session: WorkoutSession) => WorkoutSession) {
  queryClient.setQueryData<WorkoutSession>(queryKeys.session(id), (s) => s && patch(s));
  queryClient.setQueryData<WorkoutSession[]>(queryKeys.sessions, (list) => list?.map((s) => (s.id === id ? patch(s) : s)));
}

export function useSession(id: Uuid | undefined) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: queryKeys.session(id ?? ''),
    queryFn: async () => {
      const session = withUnsaved(await apiClient.getSession(id as Uuid), queryClient.getQueryData<WorkoutSession>(queryKeys.session(id as Uuid)));
      putInList(queryClient, session);
      return session;
    },
    enabled: id !== undefined,
    initialData: () => queryClient.getQueryData<WorkoutSession[]>(queryKeys.sessions)?.find((s) => s.id === id),
    initialDataUpdatedAt: 0,
  });
}

// Creates a session, with exercises already in it when started from a template.
export function useStartSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ exercise_ids, ...input }: CreateSessionInput & { exercise_ids: Uuid[] }) => {
      const session = await apiClient.createSession(input);
      const exercises: LoggedExercise[] = [];
      try {
        // One by one: the server numbers an exercise by counting the others.
        for (const id of exercise_ids) exercises.push(await apiClient.addLoggedExercise({ type: 'session', id: session.id }, id));
      } catch {
        // The workout itself is there; what's missing can be added by hand.
      }
      return { ...session, exercises };
    },
    onSuccess: (session) => putSession(queryClient, session),
  });
}

export function useUpdateSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: Uuid; patch: UpdateSessionInput }) => apiClient.updateSession(id, patch),
    onSuccess: (session) => putSession(queryClient, session),
  });
}

export function useCompleteSession(id: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    // In line behind sets still being saved: the server takes the last set's
    // time as the end of the workout.
    ...sessionEdits(id),
    mutationFn: () => apiClient.completeSession(id),
    onSuccess: (session) => putSession(queryClient, session),
  });
}

export function useDeleteSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => apiClient.deleteSession(id),
    onSuccess: (_void, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.session(id) });
      dropSession(queryClient, id);
    },
    onError: () => queryClient.invalidateQueries({ queryKey: queryKeys.sessions }),
  });
}

// --- logged exercises and sets ---
//
// Only for sessions: the server has no exercises on templates yet. Every
// change shows right away and is patched with what the server answers.
// Changes to one session are sent one after the other ("scope"), because the
// server numbers a new set by counting the ones it already has.

const sessionEdits = (session_id: Uuid) => ({ scope: { id: `session-${session_id}` }, networkMode: 'always' as const });

export function patchSets(session: WorkoutSession, logged_exercise_id: Uuid, patch: (sets: ExerciseSet[]) => ExerciseSet[]): WorkoutSession {
  return {
    ...session,
    exercises: session.exercises.map((le) => (le.id === logged_exercise_id ? { ...le, sets: patch(le.sets) } : le)),
  };
}

export function useAddLoggedExercise(session_id: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    ...sessionEdits(session_id),
    mutationFn: (exercise_id: Uuid) => apiClient.addLoggedExercise({ type: 'session', id: session_id }, exercise_id),
    onSuccess: (added) => patchSession(queryClient, session_id, (s) => ({ ...s, exercises: [...s.exercises.filter((le) => le.id !== added.id), added] })),
  });
}

export function useRemoveLoggedExercise(session_id: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    ...sessionEdits(session_id),
    mutationFn: (logged_exercise_id: Uuid) => apiClient.removeLoggedExercise({ type: 'session', id: session_id }, logged_exercise_id),
    onMutate: (logged_exercise_id) =>
      patchSession(queryClient, session_id, (s) => ({ ...s, exercises: s.exercises.filter((le) => le.id !== logged_exercise_id) })),
    onError: () => queryClient.invalidateQueries({ queryKey: queryKeys.session(session_id) }),
  });
}

export const isUnsaved = (set: ExerciseSet) => set.id.startsWith('unsaved-');

// A reload that overtakes a set on its way to the server mustn't hide it.
function withUnsaved(fresh: WorkoutSession, shown: WorkoutSession | undefined): WorkoutSession {
  const waiting = shown?.exercises.flatMap((le) => le.sets.filter(isUnsaved)) ?? [];
  return waiting.reduce(
    (session, set) =>
      patchSets(session, set.logged_exercise_id, (sets) =>
        sets.some((s) => Date.parse(s.logged_at ?? '') === Date.parse(set.logged_at ?? '')) ? sets : [...sets, set]
      ),
    fresh
  );
}

export function useLogSet(session_id: Uuid) {
  const queryClient = useQueryClient();
  const queryKey = queryKeys.session(session_id);
  return useMutation({
    ...sessionEdits(session_id),
    mutationFn: ({ logged_exercise_id, input }: { logged_exercise_id: Uuid; input: CreateSetInput; key: string }) =>
      apiClient.addSet({ type: 'session', id: session_id }, logged_exercise_id, input),
    onMutate: async ({ logged_exercise_id, input, key }) => {
      await queryClient.cancelQueries({ queryKey });
      const { sets } = queryClient.getQueryData<WorkoutSession>(queryKey)?.exercises.find((le) => le.id === logged_exercise_id) ?? { sets: [] };
      const unsaved: ExerciseSet = { ...input, id: `unsaved-${key}`, logged_exercise_id, position: sets.length };
      patchSession(queryClient, session_id, (s) => patchSets(s, logged_exercise_id, (all) => [...all, unsaved]));
    },
    onSuccess: (set, { logged_exercise_id, key }) =>
      patchSession(queryClient, session_id, (s) =>
        patchSets(s, logged_exercise_id, (all) => {
          const at = all.findIndex((x) => x.id === `unsaved-${key}`);
          const rest = all.filter((x) => x.id !== set.id);
          return at < 0 ? [...rest, set] : rest.map((x) => (x.id === `unsaved-${key}` ? set : x));
        })
      ),
    onError: (_error, { logged_exercise_id, key }) => {
      patchSession(queryClient, session_id, (s) => patchSets(s, logged_exercise_id, (all) => all.filter((x) => x.id !== `unsaved-${key}`)));
      // It may have arrived with only the answer getting lost.
      queryClient.invalidateQueries({ queryKey });
    },
  });
}

export function useUpdateSet(session_id: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    ...sessionEdits(session_id),
    mutationFn: ({ set, patch }: { set: ExerciseSet; patch: UpdateSetInput }) =>
      apiClient.updateSet({ type: 'session', id: session_id }, set.logged_exercise_id, set.id, patch),
    onMutate: async ({ set, patch }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.session(session_id) });
      const changed = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
      patchSession(queryClient, session_id, (s) =>
        patchSets(s, set.logged_exercise_id, (all) => all.map((x) => (x.id === set.id ? { ...x, ...changed } : x)))
      );
    },
    onSuccess: (updated) =>
      patchSession(queryClient, session_id, (s) =>
        patchSets(s, updated.logged_exercise_id, (all) => all.map((x) => (x.id === updated.id ? updated : x)))
      ),
    onError: () => queryClient.invalidateQueries({ queryKey: queryKeys.session(session_id) }),
  });
}

export function useDeleteSet(session_id: Uuid) {
  const queryClient = useQueryClient();
  return useMutation({
    ...sessionEdits(session_id),
    mutationFn: (set: ExerciseSet) => apiClient.deleteSet({ type: 'session', id: session_id }, set.logged_exercise_id, set.id),
    onMutate: (set) =>
      patchSession(queryClient, session_id, (s) => patchSets(s, set.logged_exercise_id, (all) => all.filter((x) => x.id !== set.id))),
    onError: () => queryClient.invalidateQueries({ queryKey: queryKeys.session(session_id) }),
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
