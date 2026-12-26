/** Provides an overview map centered on Yangon. */
import { useEffect, useRef } from 'react';
import { map } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { createOpenStreetMapLayer } from '../ApiRequests/external/openStreetMap';

/** Creates a Yangon map preview and removes the Leaflet instance on unmount. */
export function MapPreview() {
  const mapElement = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = mapElement.current;
    if (!element) return;

    const preview = map(element).setView([16.8409, 96.1735], 12);
    createOpenStreetMapLayer().addTo(preview);
    return () => { preview.remove(); };
  }, []);

  return <div ref={mapElement} className="mt-6 h-96 rounded-lg border border-slate-200" aria-label="Map preview" />;
}
