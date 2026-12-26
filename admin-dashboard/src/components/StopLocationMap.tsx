/** Provides an interactive Leaflet map for selecting or displaying a stop location. */
import { useEffect, useRef } from 'react';
import { divIcon, latLng, map, marker, type Map as LeafletMap, type Marker, type LeafletMouseEvent } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { createOpenStreetMapLayer } from '../ApiRequests/external/openStreetMap';

/** Represents a geographic position using latitude and longitude. */
export interface StopCoordinates { latitude: number; longitude: number; }

const stopIcon = divIcon({ className: 'stop-map-marker', html: '<span></span>', iconSize: [26, 26], iconAnchor: [13, 13] });

/** Converts Leaflet coordinates to dashboard coordinates rounded to six decimal places. */
function roundedPosition(point: { lat: number; lng: number }): StopCoordinates {
  const wrapped = latLng(point.lat, point.lng).wrap();
  return { latitude: Number(wrapped.lat.toFixed(6)), longitude: Number(wrapped.lng.toFixed(6)) };
}

/** Manages the interactive map and marker for the selected stop position. */
export function StopLocationMap({ position, disabled = false, onSelect }: {
  position: StopCoordinates | null;
  disabled?: boolean;
  onSelect?: (location: StopCoordinates) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const initial = useRef(position);
  const mapInstance = useRef<LeafletMap | null>(null);
  const pin = useRef<Marker | null>(null);
  const editable = !disabled && onSelect !== undefined;

  useEffect(() => {
    if (!element.current) return;
    const location = initial.current;
    const preview = map(element.current).setView(location ? [location.latitude, location.longitude] : [16.8409, 96.1735], location ? 16 : 12);
    createOpenStreetMapLayer().addTo(preview);
    mapInstance.current = preview;
    return () => { preview.remove(); mapInstance.current = null; pin.current = null; };
  }, []);

  useEffect(() => {
    const preview = mapInstance.current;
    if (!preview || !editable || !onSelect) return;
    /** Reports the position of a map click to the parent component. */
    const select = (event: LeafletMouseEvent) => onSelect(roundedPosition(event.latlng));
    preview.on('click', select);
    return () => { preview.off('click', select); };
  }, [editable, onSelect]);

  useEffect(() => {
    const preview = mapInstance.current;
    if (!preview) return;
    if (!position) {
      pin.current?.remove(); pin.current = null;
      return;
    }
    const point = latLng(position.latitude, position.longitude);
    const current = pin.current ?? marker(point, { icon: stopIcon, draggable: editable, title: 'Stop location pin' }).addTo(preview);
    pin.current = current;
    current.setLatLng(point);
    if (editable) current.dragging?.enable(); else current.dragging?.disable();
    if (!preview.getBounds().contains(point)) preview.panTo(point, { animate: false });
    /** Reports the final marker position after an editable drag. */
    const move = () => { if (editable && onSelect) onSelect(roundedPosition(current.getLatLng())); };
    current.on('dragend', move);
    return () => { current.off('dragend', move); };
  }, [position?.latitude, position?.longitude, editable, onSelect]);

  return <div ref={element} className="stop-location-map" aria-label="Stop location map" />;
}
