import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getAuthErrorMessage } from './accountAccess';

type RecordStatus = 'active' | 'retired';
type RecordItem = { id: string; status: RecordStatus };
type RecordQuery = { search: string; status: RecordStatus | 'all'; page: number; pageSize: number };
type RecordList<T> = { items: T[]; page: number; pageSize: number; total: number };
type Action<T> = { kind: 'create' } | { kind: 'view' | 'edit' | 'retire'; record: T };

interface ManagementApi<T, Input> {
  list(token: string, query: RecordQuery, signal?: AbortSignal): Promise<RecordList<T>>;
  get(token: string, id: string): Promise<T>;
  create(token: string, input: Input): Promise<T>;
  update(token: string, id: string, input: Input): Promise<T>;
  retire(token: string, id: string): Promise<void>;
  label(record: T): string;
}

const pageSize = 25;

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
    if (action?.kind === 'view' || action?.kind === 'retire') actionHeading.current?.focus();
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

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setQuery(current => ({ ...current, search: search.trim(), page: 1 }));
  }
  function refresh() { setRevision(current => current + 1); }
  function add() { setAction({ kind: 'create' }); setActionError(''); setNotice(''); }

  async function open(kind: 'view' | 'edit' | 'retire', id: string) {
    setBusy(true); setActionError(''); setNotice(''); setAction(null);
    try {
      const record = await api.get(token, id);
      setAction({ kind: record.status === 'retired' ? 'view' : kind, record });
    } catch (error) { setActionError(getAuthErrorMessage(error)); }
    finally { setBusy(false); }
  }

  async function save(values: Input) {
    if (!action || (action.kind !== 'create' && action.kind !== 'edit')) return;
    setBusy(true); setActionError('');
    try {
      const record = action.kind === 'create' ? await api.create(token, values) : await api.update(token, action.record.id, values);
      setNotice(`${api.label(record)} ${action.kind === 'create' ? 'created' : 'updated'}.`);
      setAction(null); refresh();
    } catch (error) { setActionError(getAuthErrorMessage(error)); }
    finally { setBusy(false); }
  }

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

  function cancelAction() { setAction(null); setActionError(''); }

  return { search, setSearch, query, setQuery, result, loading, listError, action, actionError, busy, notice,
    actionHeading, submitSearch, add, open, save, retire, cancelAction, refresh,
    pages: Math.max(1, Math.ceil((result?.total ?? 0) / pageSize)) };
}
