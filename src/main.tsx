import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';

import '@fontsource-variable/schibsted-grotesk';

import { queryClient } from './queryClient';
import { App } from './App';
import { AuthProvider } from './auth/AuthContext';

const reactRoot = createRoot(document.getElementById('react-root')!);
reactRoot.render(
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <App />
    </AuthProvider>
  </QueryClientProvider>
);
