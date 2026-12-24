export class ApiRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function requestApi(path: string, options: RequestInit, messages = {
  network: 'Could not reach the API. Try again.', failure: 'The API is temporarily unavailable.',
}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { ...options, cache: 'no-store' });
  } catch {
    throw new ApiRequestError(0, messages.network);
  }
  if (!response.ok) {
    const body: { error?: string } | null = await response.json().catch(() => null);
    throw new ApiRequestError(response.status, body?.error ?? messages.failure);
  }
  return response;
}
