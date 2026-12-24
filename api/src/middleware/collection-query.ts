const positiveInteger = /^[1-9][0-9]*$/;

function parseInteger(value: unknown, fallback: number) {
  if (value === undefined) return fallback;
  return typeof value === 'string' && positiveInteger.test(value) ? Number(value) : NaN;
}

export function parseCollectionQuery(query: Record<string, unknown>): {
  search: string; status: 'active' | 'retired' | 'all'; page: number; pageSize: number;
} | null {
  const { search, status, page, pageSize } = query;
  const currentPage = parseInteger(page, 1);
  const size = parseInteger(pageSize, 25);
  if ((search !== undefined && typeof search !== 'string')
      || (status !== undefined && status !== 'active' && status !== 'retired' && status !== 'all')
      || !Number.isSafeInteger(currentPage) || currentPage < 1
      || !Number.isSafeInteger(size) || size < 1 || size > 100
      || !Number.isSafeInteger((currentPage - 1) * size)
      || (typeof search === 'string' && search.includes('\0'))) return null;

  return { search: search?.trim() ?? '', status: status ?? 'active', page: currentPage, pageSize: size };
}
