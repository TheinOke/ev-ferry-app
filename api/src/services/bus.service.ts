import type { CreateBusRequest, ListBusesQuery, UpdateBusRequest } from '../models/bus.js';
import type { createBusRepository } from '../repositories/bus.repository.js';

export class BusError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function createBusService(repository: ReturnType<typeof createBusRepository>) {
  return {
    list(actorId: string, query: ListBusesQuery) {
      return repository.list(actorId, { search: query.search ?? '', status: query.status ?? 'active',
        page: query.page ?? 1, pageSize: query.pageSize ?? 25, available: query.available });
    },
    async get(actorId: string, id: string) {
      const bus = await repository.get(actorId, id);
      if (!bus) throw new BusError(404, 'Bus not found');
      return bus;
    },
    create(actorId: string, input: CreateBusRequest) { return repository.create(actorId, input); },
    async update(actorId: string, id: string, input: UpdateBusRequest) {
      const bus = await repository.update(actorId, id, input);
      if (bus === 'retired') throw new BusError(409, 'A retired bus cannot be updated');
      if (!bus) throw new BusError(404, 'Bus not found');
      return bus;
    },
    async retire(actorId: string, id: string) {
      if (!await repository.retire(actorId, id)) throw new BusError(404, 'Bus not found');
    },
  };
}
