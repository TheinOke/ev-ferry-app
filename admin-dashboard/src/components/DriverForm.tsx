/** Provides driver details and dedicated registered phone number change forms. */
import { useState, type FormEvent } from 'react';
import type { CreateDriverRequest, Driver, UpdateDriverRequest } from '../Models/Driver';
import { AvailabilityToggle } from './AvailabilityToggle';

const internationalPhone = /^\+[1-9][0-9]{7,14}$/;

interface DriverFormProps {
  driver?: Driver;
  busy: boolean;
  onSave: (values: CreateDriverRequest, updateValues?: UpdateDriverRequest) => void;
  onCancel: () => void;
}

/** Renders create and edit fields while respecting registered phone and running assignment constraints. */
export function DriverForm({ driver, busy, onSave, onCancel }: DriverFormProps) {
  const [fullName, setFullName] = useState(driver?.fullName ?? '');
  const [phone, setPhone] = useState(driver?.phone ?? '');
  const [licenseNumber, setLicenseNumber] = useState(driver?.licenseNumber ?? '');
  const [available, setAvailable] = useState(driver?.available ?? true);
  const running = driver?.runningAssignmentLocked ?? false;
  const valid = fullName.trim() && (driver || internationalPhone.test(phone.trim()));

  /** Validates driver details and submits create and update fields while respecting assignment locks. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !valid) return;
    const fields = { fullName: fullName.trim(), licenseNumber: licenseNumber.trim() || null,
      ...(running && driver?.available ? {} : { available }) };
    onSave({ ...fields, phone: phone.trim() }, fields);
  }

  return <form className="line-form" onSubmit={submit} aria-busy={busy}>
    <div className="line-form-fields">
      <label htmlFor="driver-name">Full name
        <input id="driver-name" autoFocus required value={fullName} disabled={busy} onChange={event => setFullName(event.target.value)} />
      </label>
      {driver ? <div>
        <label htmlFor="driver-registered-phone">Registered phone number
          <input id="driver-registered-phone" value={driver.phone ?? ''} readOnly aria-describedby="driver-phone-help" />
        </label>
        <p id="driver-phone-help" className="bus-capacity-note">Use Change phone number to update the sign-in number.</p>
      </div> : <div>
        <label htmlFor="driver-phone">Phone number
          <input id="driver-phone" type="tel" autoComplete="tel" required value={phone} disabled={busy} onChange={event => setPhone(event.target.value)}
            pattern="\+[1-9][0-9]{7,14}" placeholder="+959123456789" aria-describedby="driver-phone-format" />
        </label>
        <p id="driver-phone-format" className="bus-capacity-note">Include the international country code. An OTP sign-in account will be created.</p>
      </div>}
      <label htmlFor="driver-licence">Driving licence number <span className="font-normal text-slate-500">(optional)</span>
        <input id="driver-licence" value={licenseNumber} disabled={busy} onChange={event => setLicenseNumber(event.target.value)} />
      </label>
      <div>
        <p className="text-sm font-medium text-slate-800">Availability</p>
        <AvailabilityToggle available={available} disabled={busy || (running && available)} label="Driver availability" onChange={setAvailable} />
        {running ? <p className="bus-capacity-note">Replace the driver on the running departure before marking them unavailable.</p>
          : !available && <p className="muted">Unavailable drivers cannot receive new assignments.</p>}
      </div>
    </div>
    <div className="flex flex-wrap gap-2">
      <button className="primary-button" disabled={busy || !valid}>{busy ? 'Saving…' : driver ? 'Save changes' : 'Create driver'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

/** Validates and confirms the replacement registered phone number under the account's change restrictions. */
export function DriverPhoneForm({ driver, busy, onSave, onCancel }: {
  driver: Driver;
  busy: boolean;
  onSave: (phone: string) => void;
  onCancel: () => void;
}) {
  const [phone, setPhone] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const locked = driver.runningAssignmentLocked || !driver.phoneChangeAllowed;
  const valid = internationalPhone.test(phone.trim()) && phone.trim() !== driver.phone;

  /** Submits the trimmed replacement phone only when valid, permitted, and confirmed. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && !locked && valid && confirmed) onSave(phone.trim());
  }

  return <form className="line-form" onSubmit={submit} aria-busy={busy}>
    <p className="muted">{driver.fullName} · Current phone {driver.phone ?? 'Not registered'}</p>
    <p className="form-notice">Changing the number signs the driver out of all sessions and invalidates previous OTPs. They must verify an OTP using the new number.</p>
    {locked && <p className="form-error" role="alert">{driver.runningAssignmentLocked
      ? 'Replace the driver on the running departure before changing the phone number.'
      : 'Root access is required to change this account’s phone number.'}</p>}
    <div className="line-form-fields">
      <label htmlFor="driver-new-phone">New phone number
        <input id="driver-new-phone" autoFocus type="tel" required pattern="\+[1-9][0-9]{7,14}" placeholder="+959123456789" value={phone}
          disabled={busy || locked} onChange={event => { setPhone(event.target.value); setConfirmed(false); }} />
      </label>
    </div>
    <label className="driver-confirmation">
      <input type="checkbox" checked={confirmed} disabled={busy || locked} onChange={event => setConfirmed(event.target.checked)} />
      I confirm the new number and understand that existing sessions will end.
    </label>
    <div className="flex flex-wrap gap-2">
      <button className="primary-button" disabled={busy || locked || !valid || !confirmed}>{busy ? 'Changing…' : 'Change phone number'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
