/** Requests street-level driving routes using the OSRM routing service. */

type RoutePoint = [latitude: number, longitude: number];

interface RouteResponse {
  code: string;
  routes?: { geometry: { coordinates: [longitude: number, latitude: number][] } }[];
}

const routingServer = import.meta.env.VITE_OSRM_URL || 'https://router.project-osrm.org';

/** Returns the road geometry through the supplied stops in their existing order. */
export async function getDrivingRoute(points: RoutePoint[], signal: AbortSignal): Promise<RoutePoint[]> {
  if (points.length < 2) return [];

  // OSRM expects longitude first, while Leaflet expects latitude first.
  const waypoints = points.map(([latitude, longitude]) => `${longitude},${latitude}`).join(';');
  const url = `${routingServer.replace(/\/$/, '')}/route/v1/driving/${waypoints}?overview=full&geometries=geojson&steps=false&generate_hints=false`;
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Could not load the driving route.');

  const result: RouteResponse = await response.json();
  const coordinates = result.routes?.[0]?.geometry.coordinates;
  if (result.code !== 'Ok' || !coordinates || coordinates.length < 2) {
    throw new Error('No driving route found.');
  }

  return coordinates.map(([longitude, latitude]) => [latitude, longitude]);
}
