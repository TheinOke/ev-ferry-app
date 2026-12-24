import type { ApiHealth } from '../../Models/ApiHealth';

export async function getApiHealth(signal: AbortSignal): Promise<ApiHealth> {
  const response = await fetch('/api/health', { signal });
  return response.ok ? 'connected' : 'unavailable';
}
