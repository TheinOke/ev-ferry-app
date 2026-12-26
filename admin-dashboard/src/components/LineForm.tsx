/** Collects the editable fields of a transport line. */
import { useState, type FormEvent } from 'react';
import type { CreateLineRequest, Line } from '../Models/Line';

interface LineFormProps {
  line?: Line;
  busy: boolean;
  onSave: (values: CreateLineRequest) => void;
  onCancel: () => void;
}

/** Renders line creation and editing fields with save and cancel controls. */
export function LineForm({ line, busy, onSave, onCancel }: LineFormProps) {
  const [code, setCode] = useState(line?.code ?? '');
  const [name, setName] = useState(line?.name ?? '');
  const [description, setDescription] = useState(line?.description ?? '');

  /** Validates and normalizes the line fields before saving. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && code.trim() && name.trim()) onSave({ code: code.trim(), name: name.trim(), description: description.trim() || null });
  }

  return <form className="line-form" onSubmit={submit} aria-busy={busy}>
    <div className="line-form-fields">
      <label htmlFor="line-code">Line code<input id="line-code" autoFocus required value={code} disabled={busy} onChange={e => setCode(e.target.value)} /></label>
      <label htmlFor="line-name">Line name<input id="line-name" required value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label>
      <label className="line-description" htmlFor="line-description">Description <span className="font-normal text-slate-500">(optional)</span>
        <textarea id="line-description" rows={3} value={description} disabled={busy} onChange={e => setDescription(e.target.value)} />
      </label>
    </div>
    <div className="flex flex-wrap gap-2">
      <button className="primary-button" disabled={busy || !code.trim() || !name.trim()}>{busy ? 'Saving…' : line ? 'Save changes' : 'Create line'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}
