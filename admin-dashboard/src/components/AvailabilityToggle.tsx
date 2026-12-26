/** Provides the shared accessible availability switch for dispatch resources. */
/** Renders an accessible switch and reports the next availability value when activated. */
export function AvailabilityToggle({ available, disabled, label, onChange }: {
  available: boolean;
  disabled?: boolean;
  label: string;
  onChange: (available: boolean) => void;
}) {
  return <button type="button" role="switch" aria-checked={available} aria-label={label}
    className="bus-availability-switch" disabled={disabled} onClick={() => onChange(!available)}>
    <span className="bus-switch-track" aria-hidden="true"><span /></span>
    <span>{available ? 'Available' : 'Unavailable'}</span>
  </button>;
}
