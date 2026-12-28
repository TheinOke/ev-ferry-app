export type CommuteKind='morning'|'evening';
export interface FerryAssignmentInput {
  serviceWindowId:string;
  pickupStopId:string;
  dropoffStopId:string;
  startsOn:string;
  lastServiceDay:string|null;
}
export interface FerryAssignmentQuery {
  serviceDate:string;
  search:string;
  lineId?:string;
  assignmentStatus?:'assigned'|'morning_unassigned'|'evening_unassigned'|'unassigned';
  onboardingStatus?:'pending_verification'|'linked'|'account_unavailable';
  page:number;
  pageSize:number;
}
