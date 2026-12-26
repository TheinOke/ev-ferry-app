export type ServiceType = 'morning' | 'evening' | 'off_peak';
export type RecordStatus = 'active' | 'retired';
export type DepartureStatus = 'draft' | 'published' | 'running' | 'completed' | 'cancelled';
export interface RouteStopInput { stopId: string; position: number }
export interface RouteStop extends RouteStopInput { id: string; name: string; latitude: number; longitude: number }
export interface CreateRouteRequest {
  lineId: string; name: string; serviceType: ServiceType; startsAt: string; endsAt: string;
  description?: string | null; stops: RouteStopInput[];
}
export type UpdateRouteRequest = Partial<CreateRouteRequest>;
export interface ServiceWindow { startsAt: string | null; endsAt: string | null }
export interface Route extends Omit<CreateRouteRequest, 'stops' | 'description' | 'startsAt' | 'endsAt'>, ServiceWindow {
  id: string; routeVersionId: string; version: number; lineName: string; stops: RouteStop[];
  description: string | null; latest: boolean; retirementLocked: boolean; status: RecordStatus; retiredAt: string | null;
}
export interface StopTime { routeStopId: string; scheduledTime: string }
export interface CreateWeeklyTimetableRequest {
  routeId: string; routeVersionId?: string; busId: string; driverId: string; weekdays: number[]; stopTimes: StopTime[];
}
export type UpdateWeeklyTimetableRequest = Partial<Omit<CreateWeeklyTimetableRequest, 'routeId'>>;
export interface WeeklyTimetable extends Omit<CreateWeeklyTimetableRequest, 'routeVersionId'>, ServiceWindow {
  id: string; routeVersionId: string; routeVersion: number; routeName: string; needsReview: boolean;
  retirementLocked: boolean; status: RecordStatus; retiredAt: string | null;
}
export interface GenerateDeparturesRequest { startDate: string; endDate: string }
export type GenerationResult = { date: string; status: 'generated' | 'existing'; departureId: string }
  | { date: string; status: 'skipped'; reason: string };
export interface GenerateDeparturesResponse { generated: number; existing: number; skipped: number; results: GenerationResult[] }
export interface DepartureStop { id: string; stopId: string; name: string; position: number; scheduledAt: string }
export interface Departure extends ServiceWindow {
  id: string; timetableId: string | null; routeId: string; routeVersionId: string; routeVersion: number;
  routeName: string; serviceDate: string; scheduledStartAt: string; scheduledEndAt: string; status: DepartureStatus;
  busId: string | null; driverId: string | null; stops: DepartureStop[];
}
export interface ReassignDepartureRequest { busId: string; driverId: string }
export interface PublishDepartureRequest { regularSeats?: number }
export interface ScheduleQuery {
  search: string; status: RecordStatus | 'all'; page: number; pageSize: number;
  companyId?: string; lineId?: string; serviceType?: ServiceType; routeId?: string;
}
export interface DepartureQuery extends Omit<ScheduleQuery, 'status' | 'lineId' | 'serviceType'> {
  status: DepartureStatus | 'all'; startDate?: string; endDate?: string; timetableId?: string;
}
export interface Paginated<T> { items: T[]; page: number; pageSize: number; total: number }
