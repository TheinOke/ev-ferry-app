/** Defines the company directory record returned by the API. */
/** Represents a company in the accessible directory. */
export interface Company {
  id: string;
  name: string;
}

export type CompanyStatus = 'active' | 'retired';
export interface ManagedCompany {
  id: string;
  code: string;
  name: string;
  status: CompanyStatus;
  createdAt: string;
  retiredAt: string | null;
  activeHrCount: number;
  enrolledRiderCount: number;
  pendingRegistrationCount: number;
}
export interface CompanyBillingSummary {
  agreementId: string;
  monthlyFeeMmk: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
}
export interface CompanyRetirementBlockers {
  currentOrFutureMemberships: number;
  confirmedSponsoredBookings: number;
  activeCoveredRides: number;
}
export interface CompanyDetails extends ManagedCompany {
  currentBillingAgreement: CompanyBillingSummary | null;
  retirementBlockers: CompanyRetirementBlockers;
}
export interface CreateCompanyRequest { code: string; name: string; }
export type UpdateCompanyRequest = Partial<CreateCompanyRequest>;
export interface ListCompaniesQuery {
  search?: string;
  status?: CompanyStatus | 'all';
  page?: number;
  pageSize?: number;
}
export interface CompanyListResponse {
  items: ManagedCompany[];
  page: number;
  pageSize: number;
  total: number;
}
