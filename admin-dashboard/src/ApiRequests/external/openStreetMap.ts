/** Creates the shared OpenStreetMap tile layer for dashboard maps. */
import { tileLayer } from 'leaflet';

/** Creates an attributed OpenStreetMap tile layer for use by Leaflet maps. */
export function createOpenStreetMapLayer() {
  return tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  });
}
