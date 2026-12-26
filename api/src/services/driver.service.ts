import type { CreateDriverRequest, ListDriversQuery, UpdateDriverRequest } from '../models/driver.js';
import type { Driver } from '../models/driver.js';
import type { createDriverRepository } from '../repositories/driver.repository.js';

export class DriverError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function requireUpdatedDriver(driver: Driver | 'retired' | null): Driver {
  if (driver === 'retired') throw new DriverError(409, 'A retired driver cannot be updated');
  if (!driver) throw new DriverError(404, 'Driver not found');
  return driver;
}

export function createDriverService(repository: ReturnType<typeof createDriverRepository>) {
  return {
    list(actorId: string, query: ListDriversQuery) {
      return repository.list(actorId, { search: query.search ?? '', status: query.status ?? 'active',
        page: query.page ?? 1, pageSize: query.pageSize ?? 25, available: query.available });
    },
    async get(actorId: string, id: string) {
      const driver = await repository.get(actorId, id);
      if (!driver) throw new DriverError(404, 'Driver not found');
      return driver;
    },
    create(actorId: string, input: CreateDriverRequest) { return repository.create(actorId, input); },
    async update(actorId: string, id: string, input: UpdateDriverRequest) {
      return requireUpdatedDriver(await repository.update(actorId, id, input));
    },
    async changePhone(actorId: string, id: string, phone: string) {
      return requireUpdatedDriver(await repository.changePhone(actorId, id, phone));
    },
    async retire(actorId: string, id: string) {
      if (!await repository.retire(actorId, id)) throw new DriverError(404, 'Driver not found');
    },
  };
}
