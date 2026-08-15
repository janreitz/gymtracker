// Swap MockApiClient for a real fetch-based RestApiClient here once the
// axum backend exists (see DESIGN.md "Cross-session dependency"). Nothing
// outside this file should import MockApiClient directly.

import { ApiClient } from './client';
import { MockApiClient } from './mockClient';

export const apiClient: ApiClient = new MockApiClient();

export * from './client';
