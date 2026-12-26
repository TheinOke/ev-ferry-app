/** Checks whether the dashboard can reach a healthy API endpoint. */
import type { ApiHealth } from '../../Models/ApiHealth';

/** Checks the API health endpoint with support for cancellation. */
export async function getApiHealth(signal: AbortSignal): Promise<ApiHealth> {
  const response = await fetch('/api/health', { signal });
  return response.ok ? 'connected' : 'unavailable';
}
