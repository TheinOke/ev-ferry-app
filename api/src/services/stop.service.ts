import type { CreateStopRequest, ListStopsQuery, UpdateStopRequest } from '../models/stop.js';
import type { createStopRepository } from '../repositories/stop.repository.js';

export class StopError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function createStopService(repository: ReturnType<typeof createStopRepository>) {
  return {
    list(actorId: string, query: ListStopsQuery) {
      return repository.list(actorId, { search: query.search ?? '', status: query.status ?? 'active',
        page: query.page ?? 1, pageSize: query.pageSize ?? 25 });
    },
    async get(actorId: string, id: string) {
      const stop = await repository.get(actorId, id);
      if (!stop) throw new StopError(404, 'Stop not found');
      return stop;
    },
    create(actorId: string, input: CreateStopRequest) { return repository.create(actorId, input); },
    async update(actorId: string, id: string, input: UpdateStopRequest) {
      const stop = await repository.update(actorId, id, input);
      if (stop === 'retired') throw new StopError(409, 'A retired stop cannot be updated');
      if (!stop) throw new StopError(404, 'Stop not found');
      return stop;
    },
    async retire(actorId: string, id: string) {
      if (!await repository.retire(actorId, id)) throw new StopError(404, 'Stop not found');
    },
  };
}
