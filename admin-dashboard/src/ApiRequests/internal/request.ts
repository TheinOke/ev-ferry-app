/** Provides shared HTTP request and error handling for internal API clients. */
/** Represents an API request failure with an HTTP status and displayable message. */
export class ApiRequestError extends Error {
  /** Initializes the request error with its status and message. */
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Sends a request through the API proxy, disables caching, and converts network and HTTP failures into API errors. */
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
