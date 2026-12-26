/** Defines the human-readable labels for API connection states. */
import type { ApiHealthStatus } from '../Models/ApiHealth';

export const apiHealthLabel: Record<ApiHealthStatus, string> = {
  checking: 'Checking API',
  connected: 'API and database connected',
  unavailable: 'API unavailable',
};
