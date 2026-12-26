/** Collects stop details and synchronizes map selections with coordinate inputs. */
import { useCallback, useState, type FormEvent } from 'react';
import type { CreateStopRequest, Stop } from '../Models/Stop';
import { StopLocationMap, type StopCoordinates } from './StopLocationMap';

/** Validates coordinate input and returns a numeric position or null. */
function parsePosition(latitude: string, longitude: string): StopCoordinates | null {
  if (!latitude.trim() || !longitude.trim()) return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { latitude: lat, longitude: lng };
}

interface StopFormProps {
  stop?: Stop;
  busy: boolean;
  onSave: (values: CreateStopRequest) => void;
  onCancel: () => void;
}

/** Renders stop fields and map selection, respecting existing location protection. */
export function StopForm({ stop, busy, onSave, onCancel }: StopFormProps) {
  const [name, setName] = useState(stop?.name ?? '');
  const [latitude, setLatitude] = useState(stop ? stop.latitude.toFixed(6) : '');
  const [longitude, setLongitude] = useState(stop ? stop.longitude.toFixed(6) : '');
  const [address, setAddress] = useState(stop?.address ?? '');
  const [landmark, setLandmark] = useState(stop?.landmark ?? '');
  const locationLocked = stop?.locationLocked ?? false;
  const position = parsePosition(latitude, longitude);

  /** Updates both coordinate inputs to six decimal places using the selected map position. */
  const selectLocation = useCallback((location: StopCoordinates) => {
    setLatitude(location.latitude.toFixed(6));
    setLongitude(location.longitude.toFixed(6));
  }, []);

  /** Validates the stop and coordinates, then submits the normalized details. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name.trim() || !position) return;
    onSave({ name: name.trim(), ...position, address: address.trim() || null, landmark: landmark.trim() || null });
  }

  return <form className="line-form" onSubmit={submit} aria-busy={busy}>
    <div className="line-form-fields">
      <label className="line-description" htmlFor="stop-name">Stop name<input id="stop-name" autoFocus required value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label>
      <div className="line-description">
        <h4 className="text-sm font-semibold text-slate-800">Location</h4>
        <p className="muted mb-2">{locationLocked ? 'Location protected. Create a new stop to relocate it.' : 'Click the map or drag the pin to select the stop. You can also enter coordinates below.'}</p>
        <StopLocationMap position={position} disabled={busy || locationLocked} onSelect={selectLocation} />
      </div>
      <label htmlFor="stop-latitude">Latitude<input id="stop-latitude" type="number" step="any" min="-90" max="90" required value={latitude} readOnly={locationLocked} disabled={busy} onChange={e => setLatitude(e.target.value)} /></label>
      <label htmlFor="stop-longitude">Longitude<input id="stop-longitude" type="number" step="any" min="-180" max="180" required value={longitude} readOnly={locationLocked} disabled={busy} onChange={e => setLongitude(e.target.value)} /></label>
      <label htmlFor="stop-address">Address <span className="font-normal text-slate-500">(optional)</span><input id="stop-address" value={address} disabled={busy} onChange={e => setAddress(e.target.value)} /></label>
      <label htmlFor="stop-landmark">Nearby landmark <span className="font-normal text-slate-500">(optional)</span><input id="stop-landmark" value={landmark} disabled={busy} onChange={e => setLandmark(e.target.value)} /></label>
    </div>
    <div className="flex flex-wrap gap-2">
      <button className="primary-button" disabled={busy || !name.trim() || !position}>{busy ? 'Saving…' : stop ? 'Save changes' : 'Create stop'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
