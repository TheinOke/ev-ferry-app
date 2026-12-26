/** Defines API connectivity and dashboard health-check states. */
/** Represents whether the API health check succeeds. */
export type ApiHealth = 'connected' | 'unavailable';
/** Includes the initial checking state alongside the API health result. */
export type ApiHealthStatus = ApiHealth | 'checking';
