import type { CompanyRosterMember } from './CompanyRoster';
export type CommuteKind='morning'|'evening';
export interface FerryAssignment {
  assignmentId:string;membershipId:string;companyId:string;employeeName:string;kind:CommuteKind;
  serviceWindowId:string;lineId:string;lineName:string;windowStartsAt:string|null;windowEndsAt:string|null;
  pickupStopId:string;pickupName:string;dropoffStopId:string;dropoffName:string;startsOn:string;lastServiceDay:string|null;
  assignmentStatus:'active'|'upcoming'|'ended'|'cancelled';onboardingStatus:CompanyRosterMember['onboardingStatus'];
  serviceReviewRequired:boolean;compatibleVersionIds:string[];createdAt:string|null;cancelledAt:string|null;
}
export interface AssignmentDirectoryRow extends CompanyRosterMember {morning:FerryAssignment|null;evening:FerryAssignment|null}
export interface AssignmentDirectory {items:AssignmentDirectoryRow[];page:number;pageSize:number;total:number;serviceDate:string;summary:{morning:number;evening:number;missing:number}}
export interface AssignmentMember {member:CompanyRosterMember;assignments:FerryAssignment[]}
export interface AssignmentStop {stopId:string;name:string;position:number;retired:boolean}
export interface AssignmentVersion {id:string;version:number;name:string;startsAt:string|null;endsAt:string|null;stops:AssignmentStop[]}
export interface AssignmentWindow {serviceWindowId:string;lineId:string;lineCode:string;lineName:string;kind:CommuteKind;startsAt:string|null;endsAt:string|null;versions:AssignmentVersion[]}
export interface AssignmentDeparture {departureId:string;serviceDate:string;pickupAt:string;dropoffAt:string;ferrySeatLimit:number}
export interface PlannedAssignmentDeparture {timetableId:string;routeVersionId:string;serviceDate:string;pickupAt:string;dropoffAt:string}
export interface AssignmentInput {serviceWindowId:string;pickupStopId:string;dropoffStopId:string;startsOn:string;lastServiceDay:string|null}
export interface AssignmentPreview {hasHistoricalUse:boolean;otherPeriods:FerryAssignment[]}
export interface AssignmentEvent {id:string;assignmentId:string;eventType:string;actorName:string;occurredAt:string;reason:string|null;previousEffective:string|null;newEffective:string|null;relatedAssignmentId:string|null}
