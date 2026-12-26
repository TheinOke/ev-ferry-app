import { useEffect, useRef } from 'react';
import { divIcon, featureGroup, latLngBounds, map, marker, polyline } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { createOpenStreetMapLayer } from '../ApiRequests/external/openStreetMap';

export interface MapStop { name: string; latitude: number; longitude: number }
export function RouteMap({ stops }: { stops: MapStop[] }) {
  const node = useRef<HTMLDivElement>(null);
  const instance = useRef<ReturnType<typeof map> | null>(null);
  const layer = useRef<ReturnType<typeof featureGroup> | null>(null);
  useEffect(() => {
    if (!node.current) return;
    const preview = map(node.current).setView([16.8409, 96.1735], 12);
    createOpenStreetMapLayer().addTo(preview);
    instance.current = preview;
    layer.current = featureGroup().addTo(preview);
    return () => { preview.remove(); instance.current = null; layer.current = null; };
  }, []);
  useEffect(() => {
    const preview = instance.current, group = layer.current;
    if (!preview || !group) return;
    group.clearLayers();
    const points = stops.map(stop => [stop.latitude, stop.longitude] as [number,number]);
    if (!points.length) return;
    if (points.length > 1) polyline(points, { color: '#0f766e', weight: 4, opacity: 0.8 }).addTo(group);
    stops.forEach((stop, index) => {
      const icon = divIcon({ className: 'route-map-marker', html: String(index + 1), iconSize: [28,28], iconAnchor: [14,14] });
      const tooltip = document.createElement('span');
      tooltip.textContent = (index + 1) + '. ' + stop.name;
      marker(points[index], { icon, title: tooltip.textContent }).bindTooltip(tooltip).addTo(group);
    });
    preview.fitBounds(latLngBounds(points), { padding: [32,32], maxZoom: 15 });
  }, [stops]);
  return <div>
    <div ref={node} className="stop-location-map" aria-label="Route stop sequence map" />
    <p className="muted mt-2 text-xs">Numbered stops and their sequence. Lines connect the stops directly.</p>
  </div>;
}
