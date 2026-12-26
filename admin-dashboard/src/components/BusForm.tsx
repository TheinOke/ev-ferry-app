/** Collects bus details for creation and editing, including seat capacity and availability. */
import { useState, type FormEvent } from 'react';
import type { Bus, CreateBusRequest, UpdateBusRequest } from '../Models/Bus';
import { AvailabilityToggle } from './AvailabilityToggle';

interface BusFormProps {
  bus?: Bus;
  busy: boolean;
  onSave: (values: CreateBusRequest, updateValues?: UpdateBusRequest) => void;
  onCancel: () => void;
}

/** Renders bus fields and respects an existing bus capacity lock. */
export function BusForm({ bus, busy, onSave, onCancel }: BusFormProps) {
  const [fleetNumber, setFleetNumber] = useState(bus?.fleetNumber ?? '');
  const [capacity, setCapacity] = useState(bus ? String(bus.seatCapacity) : '');
  const [registrationNumber, setRegistrationNumber] = useState(bus?.registrationNumber ?? '');
  const [model, setModel] = useState(bus?.model ?? '');
  const [available, setAvailable] = useState(bus?.available ?? true);
  const locked = bus?.capacityLocked ?? false;
  const seatCapacity = Number(capacity);
  const validCapacity = Number.isInteger(seatCapacity) && seatCapacity > 0 && seatCapacity <= 2_147_483_647;

  /** Validates bus fields, omits locked capacity from updates, and submits the resulting payload. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !fleetNumber.trim() || !validCapacity) return;
    const fields = { fleetNumber: fleetNumber.trim(), registrationNumber: registrationNumber.trim() || null,
      model: model.trim() || null, available };
    onSave({ ...fields, seatCapacity }, locked ? fields : undefined);
  }

  return <form className="line-form" onSubmit={submit} aria-busy={busy}>
    <div className="line-form-fields">
      <label htmlFor="bus-fleet-number">Fleet number<input id="bus-fleet-number" autoFocus required value={fleetNumber} disabled={busy} onChange={event => setFleetNumber(event.target.value)} /></label>
      <div>
        <label htmlFor="bus-capacity">Seat capacity<input id="bus-capacity" type="number" min="1" max="2147483647" step="1" required
          value={capacity} disabled={busy || locked} aria-describedby={locked ? 'bus-capacity-lock' : undefined} onChange={event => setCapacity(event.target.value)} /></label>
        {locked && <p className="bus-capacity-note" id="bus-capacity-lock">Capacity locked. Reassign active departures before changing it.</p>}
      </div>
      <label htmlFor="bus-registration">Registration number <span className="font-normal text-slate-500">(optional)</span>
        <input id="bus-registration" value={registrationNumber} disabled={busy} onChange={event => setRegistrationNumber(event.target.value)} />
      </label>
      <label htmlFor="bus-model">Model <span className="font-normal text-slate-500">(optional)</span>
        <input id="bus-model" value={model} disabled={busy} onChange={event => setModel(event.target.value)} />
      </label>
      <div className="line-description">
        <p className="text-sm font-medium text-slate-800">Availability</p>
        <AvailabilityToggle available={available} disabled={busy} label="Bus availability" onChange={setAvailable} />
        {!available && <p className="muted">This bus cannot receive new assignments while unavailable.</p>}
      </div>
    </div>
    <div className="flex flex-wrap gap-2">
      <button className="primary-button" disabled={busy || !fleetNumber.trim() || !validCapacity}>{busy ? 'Saving…' : bus ? 'Save changes' : 'Create bus'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
