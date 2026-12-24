import type { CreateLineRequest, ListLinesQuery, UpdateLineRequest } from '../models/line.js';
import type { createLineRepository } from '../repositories/line.repository.js';

export class LineError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function createLineService(repository: ReturnType<typeof createLineRepository>) {
  return {
    list(actorId: string, query: ListLinesQuery) {
      return repository.list(actorId, { search: query.search ?? '', status: query.status ?? 'active',
        page: query.page ?? 1, pageSize: query.pageSize ?? 25 });
    },
    async get(actorId: string, id: string) {
      const line = await repository.get(actorId, id);
      if (!line) throw new LineError(404, 'Line not found');
      return line;
    },
    create(actorId: string, input: CreateLineRequest) {
      return repository.create(actorId, input);
    },
    async update(actorId: string, id: string, input: UpdateLineRequest) {
      const line = await repository.update(actorId, id, input);
      if (line === 'retired') throw new LineError(409, 'A retired line cannot be updated');
      if (!line) throw new LineError(404, 'Line not found');
      return line;
    },
    async retire(actorId: string, id: string) {
      if (!await repository.retire(actorId, id)) throw new LineError(404, 'Line not found');
    },
  };
}
