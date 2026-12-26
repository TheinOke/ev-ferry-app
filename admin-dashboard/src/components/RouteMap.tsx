/** Visualizes an ordered route stop sequence on a Leaflet map. */
import { useEffect, useRef, useState } from 'react';
import { divIcon, featureGroup, latLngBounds, map, marker, polyline } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { createOpenStreetMapLayer } from '../ApiRequests/external/openStreetMap';
import { getDrivingRoute } from '../ApiRequests/external/roadRouting';

/** Describes the stop information needed for route map rendering. */
export interface MapStop { name: string; latitude: number; longitude: number }
/** Displays numbered markers and a street-level driving route for the supplied stops. */
export function RouteMap({ stops }: { stops: MapStop[] }) {
  const node = useRef<HTMLDivElement>(null);
  const instance = useRef<ReturnType<typeof map> | null>(null);
  const layer = useRef<ReturnType<typeof featureGroup> | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const [revision, setRevision] = useState(0);
  const stopKey = JSON.stringify(stops.map(({ name, latitude, longitude }) => ({ name, latitude, longitude })));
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
    const orderedStops: MapStop[] = JSON.parse(stopKey);
    const points = orderedStops.map(stop => [stop.latitude, stop.longitude] as [number, number]);
    setStatus(points.length > 1 ? 'loading' : 'idle');
    if (!points.length) return;
    orderedStops.forEach((stop, index) => {
      const icon = divIcon({ className: 'route-map-marker', html: String(index + 1), iconSize: [28,28], iconAnchor: [14,14] });
      const tooltip = document.createElement('span');
      tooltip.textContent = (index + 1) + '. ' + stop.name;
      marker(points[index], { icon, title: tooltip.textContent }).bindTooltip(tooltip).addTo(group);
    });
    preview.fitBounds(latLngBounds(points), { padding: [32,32], maxZoom: 15 });

    if (points.length < 2) return;
    const request = new AbortController();
    // Wait for stop edits to settle before requesting the driving route.
    const timer = window.setTimeout(() => {
      void getDrivingRoute(points, request.signal).then(geometry => {
        if (request.signal.aborted) return;
        const road = polyline(geometry, { color: '#0f766e', weight: 4, opacity: 0.8 }).addTo(group);
        preview.fitBounds(road.getBounds().extend(latLngBounds(points)), { padding: [32,32], maxZoom: 15 });
        setStatus('ready');
      }).catch(() => {
        if (!request.signal.aborted) setStatus('unavailable');
      });
    }, 1000);

    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [stopKey, revision]);
  return <div>
    <div ref={node} className="stop-location-map" aria-label="Route stop sequence map" />
    <p className="muted mt-2 text-xs" role="status">
      {status === 'loading' ? 'Finding the driving route…' : status === 'unavailable' ? 'Driving route unavailable. Stop locations are still shown.' :
        status === 'ready' ? 'Driving route through the numbered stops in order.' : 'Select at least two stops to preview the driving route.'}
    </p>
    {status === 'unavailable' && <button type="button" className="secondary-button mt-2" onClick={() => setRevision(value => value + 1)}>Retry route</button>}
    <p className="muted text-xs">Routing by <a className="underline" href="https://project-osrm.org/" target="_blank" rel="noreferrer">OSRM</a> · <a className="underline" href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">Fix the map</a></p>
  </div>;
}
