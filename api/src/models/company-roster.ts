export type EnrollmentStatus = 'upcoming' | 'active' | 'ended' | 'cancelled';
export type OnboardingStatus = 'pending_verification' | 'linked' | 'account_unavailable';
export interface CompanyRosterMember {
  membershipId: string;
  companyId: string;
  companyName: string;
  riderId: string | null;
  employeeName: string;
  phone: string;
  startsOn: string;
  lastServiceDay: string | null;
  enrollmentStatus: EnrollmentStatus;
  onboardingStatus: OnboardingStatus;
  registeredAt: string | null;
  linkedAt: string | null;
  offPeakApproved: boolean;
  companyRetired: boolean;
  cancelledAt: string | null;
}
export interface CompanyRosterQuery {
  search: string;
  enrollmentStatus?: EnrollmentStatus;
  onboardingStatus?: OnboardingStatus;
  effectiveOn?: string;
  page: number;
  pageSize: number;
}
export interface RosterMemberInput { employeeName: string; startsOn: string; lastServiceDay: string | null }
export interface RosterBatchRow extends RosterMemberInput { rowNumber:number; phone:string }
