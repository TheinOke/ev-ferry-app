/** Shares filtering, pagination, and record management state across dispatch pages. */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ServiceType } from '../Models/Schedule';
import { getAuthErrorMessage } from './accountAccess';

type RecordStatus = 'active' | 'retired';
type RecordItem = { id: string; status: RecordStatus };
type RecordQuery = { search: string; status: RecordStatus | 'all'; page: number; pageSize: number; available?: boolean; lineId?: string; serviceType?: ServiceType; routeId?: string };
type RecordList<T> = { items: T[]; page: number; pageSize: number; total: number };
type Action<T> = { kind: 'create' } | { kind: 'view' | 'edit' | 'retire' | 'custom'; record: T };

interface ManagementApi<T, Input> {
  list(token: string, query: RecordQuery, signal?: AbortSignal): Promise<RecordList<T>>;
  get(token: string, id: string): Promise<T>;
  create(token: string, input: Input): Promise<T>;
  update(token: string, id: string, input: Partial<Input>): Promise<T>;
  retire(token: string, id: string): Promise<void>;
  label(record: T): string;
}

const pageSize = 25;

/** Manages record lists, filters, action state, mutations, feedback, and pagination. */
export function useRecordManagement<T extends RecordItem, Input>(token: string, api: ManagementApi<T, Input>) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState<RecordQuery>({ search: '', status: 'active', page: 1, pageSize });
  const [result, setResult] = useState<RecordList<T> | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [action, setAction] = useState<Action<T> | null>(null);
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const actionHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (action?.kind === 'view' || action?.kind === 'retire' || action?.kind === 'custom') actionHeading.current?.focus();
  }, [action]);

  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setListError('');
    void api.list(token, query, request.signal).then(data => {
      if (request.signal.aborted) return;
      const lastPage = Math.max(1, Math.ceil(data.total / pageSize));
      if (data.page > lastPage) { setQuery(current => ({ ...current, page: lastPage })); return; }
      setResult(data);
      setLoading(false);
    }).catch(error => {
      if (request.signal.aborted) return;
      setListError(getAuthErrorMessage(error));
      setLoading(false);
    });
    return () => request.abort();
  }, [api, token, query, revision]);

  /** Applies the trimmed search term and returns the list to the first page. */
  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuery(current => ({ ...current, search: search.trim(), page: 1 }));
  }
  /** Triggers a reload of the current record list. */
  function refresh() { setRevision(current => current + 1); }
  /** Opens the create action and clears previous feedback. */
  function add() { setAction({ kind: 'create' }); setActionError(''); setNotice(''); }

  /** Loads the latest record before opening the requested action, using view mode for retired records. */
  async function open(kind: 'view' | 'edit' | 'retire' | 'custom', id: string) {
    setBusy(true); setActionError(''); setNotice(''); setAction(null);
    try {
      const record = await api.get(token, id);
      setAction({ kind: record.status === 'retired' ? 'view' : kind, record });
    } catch (error) { setActionError(getAuthErrorMessage(error)); }
    finally { setBusy(false); }
  }

  /** Creates or updates the selected record, reports the result, and refreshes the list. */
  async function save(values: Input, updateValues: Partial<Input> = values) {
    if (!action || (action.kind !== 'create' && action.kind !== 'edit')) return;
    setBusy(true); setActionError('');
    try {
      const record = action.kind === 'create' ? await api.create(token, values) : await api.update(token, action.record.id, updateValues);
      setNotice(`${api.label(record)} ${action.kind === 'create' ? 'created' : 'updated'}.`);
      setAction(null); refresh();
    } catch (error) { setActionError(getAuthErrorMessage(error)); }
    finally { setBusy(false); }
  }

  /** Applies a partial update directly to a record and refreshes the list. */
  async function updateFields(id: string, values: Partial<Input>, message: (record: T) => string) {
    if (busy || action) return;
    setBusy(true); setActionError(''); setNotice('');
    try {
      const record = await api.update(token, id, values);
      setNotice(message(record));
      refresh();
    } catch (error) { setActionError(getAuthErrorMessage(error)); }
    finally { setBusy(false); }
  }

  /** Retires the selected record and refreshes the list after success. */
  async function retire() {
    if (action?.kind !== 'retire') return;
    setBusy(true); setActionError('');
    try {
      await api.retire(token, action.record.id);
      setNotice(`${api.label(action.record)} retired.`);
      setAction(null); refresh();
    } catch (error) { setActionError(getAuthErrorMessage(error)); }
    finally { setBusy(false); }
  }

  /** Runs the selected custom operation and reports its result before refreshing. */
  async function completeCustomAction(operation: (record: T) => Promise<T>, message: (record: T) => string) {
    if (busy || action?.kind !== 'custom') return;
    setBusy(true); setActionError(''); setNotice('');
    try {
      const record = await operation(action.record);
      setNotice(message(record));
      setAction(null); refresh();
    } catch (error) { setActionError(getAuthErrorMessage(error)); }
    finally { setBusy(false); }
  }
  /** Closes the active action and clears its error. */
  function cancelAction() { setAction(null); setActionError(''); }

  return { search, setSearch, query, setQuery, result, loading, listError, action, actionError, busy, notice,
    actionHeading, submitSearch, add, open, save, updateFields, retire, completeCustomAction, cancelAction, refresh,
    pages: Math.max(1, Math.ceil((result?.total ?? 0) / pageSize)) };
}
