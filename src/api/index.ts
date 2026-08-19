// The axum backend now exists (see DESIGN.md "Cross-session dependency") -
// RestApiClient talks to it over /api (see restClient.ts for the field-name
// and endpoint-shape drift from the DESIGN.md sketch). Nothing outside this
// file should import RestApiClient/MockApiClient directly.

import { ApiClient } from './client';
import { RestApiClient } from './restClient';

export const apiClient: ApiClient = new RestApiClient();

export * from './client';
