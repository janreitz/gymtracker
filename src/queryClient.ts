import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // No offline/live-sync requirement (see DESIGN.md) - refetch on focus
      // is the whole cross-device sync story for v1.
      refetchOnWindowFocus: true,
      retry: 1,
    },
  },
});
