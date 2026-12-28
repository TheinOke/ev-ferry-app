export type EnrollmentStatus = 'upcoming' | 'active' | 'ended' | 'cancelled';
export type RosterOnboarding = 'pending_verification' | 'linked' | 'account_unavailable';
export interface CompanyRosterMember {
  membershipId:string; companyId:string; companyName:string; riderId:string|null; employeeName:string; phone:string;
  startsOn:string; lastServiceDay:string|null; enrollmentStatus:EnrollmentStatus; onboardingStatus:RosterOnboarding;
  registeredAt:string|null; linkedAt:string|null; offPeakApproved:boolean; companyRetired:boolean; cancelledAt:string|null;
}
export interface CompanyRosterList {
  items:CompanyRosterMember[]; page:number; pageSize:number; total:number;
  summary:{active:number;pending:number;upcoming:number;ended:number};
}
export interface RosterMemberInput {employeeName:string;startsOn:string;lastServiceDay:string|null}
export interface RosterBatchRow extends RosterMemberInput {rowNumber:number;phone:string}
export interface RosterBatchResult {
  items:Array<{rowNumber:number;status:'registered'|'failed';membershipId?:string;error?:string;code?:string}>;
  registered:number;
  failed:number;
}
export interface RosterEvent {
  id:string;eventType:string;actorName:string;occurredAt:string;reason:string|null;
  previousEffective:string|null;newEffective:string|null;changeSummary:Record<string,unknown>|null;
}
export interface RosterEndPreview {
  assignments:number;
  bookings:Array<{id:string;departureId:string;serviceDate:string;status:string}>;
  offers:Array<{id:string;bookingId:string;departureId:string;serviceDate:string}>;
}
