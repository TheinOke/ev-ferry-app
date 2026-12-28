import type { CreateCompanyRequest, ListCompaniesQuery, UpdateCompanyRequest } from '../models/company.js';
import type { createCompanyRepository } from '../repositories/company.repository.js';

export class CompanyError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export function createCompanyService(repository: ReturnType<typeof createCompanyRepository>) {
  return {
    list(actor: string, query: ListCompaniesQuery) {
      return repository.list(actor,{ search:query.search??'',status:query.status??'active',page:query.page??1,pageSize:query.pageSize??25 });
    },
    async get(actor: string, id: string) {
      const company = await repository.get(actor,id);
      if (!company) throw new CompanyError(404,'Company not found');
      return company;
    },
    async create(actor: string, input: CreateCompanyRequest) {
      const company = await repository.create(actor,input);
      if (!company) throw new CompanyError(503,'Company is temporarily unavailable');
      return company;
    },
    async update(actor: string, id: string, input: UpdateCompanyRequest) {
      const company = await repository.update(actor,id,input);
      if (company==='retired') throw new CompanyError(409,'A retired company cannot be updated');
      if (!company) throw new CompanyError(404,'Company not found');
      return company;
    },
    async retire(actor: string, id: string) {
      if (!await repository.retire(actor,id)) throw new CompanyError(404,'Company not found');
    },
  };
}
