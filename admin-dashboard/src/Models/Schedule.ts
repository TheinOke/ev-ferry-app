/** Defines routes, route versions, recurring timetables, dated departures, and their API contracts. */
/** Identifies the supported route service categories. */
export type ServiceType = 'morning' | 'evening' | 'off_peak';
/** Identifies whether a schedule record is active or retired. */
export type RecordStatus = 'active' | 'retired';
/** Identifies the lifecycle state of a dated departure. */
export type DepartureStatus = 'draft' | 'published' | 'running' | 'completed' | 'cancelled';
/** Specifies a stop and its position in the route sequence. */
export interface RouteStopInput { stopId: string; position: number }
/** Represents a route version's stop together with its display and location information. */
export interface RouteStop extends RouteStopInput { id: string; name: string; latitude: number; longitude: number }
/** Defines the fields submitted when creating a route. */
export interface CreateRouteRequest {
  lineId: string; name: string; serviceType: ServiceType; startsAt: string; endsAt: string;
  description?: string | null; stops: RouteStopInput[];
}
/** Defines the fields accepted when updating a route. */
export type UpdateRouteRequest = Partial<CreateRouteRequest>;
/** Contains the optional start and end times of a service window. */
export interface ServiceWindow { startsAt: string | null; endsAt: string | null }
/** Represents a route record returned by the API. */
export interface Route extends Omit<CreateRouteRequest, 'stops' | 'description' | 'startsAt' | 'endsAt'>, ServiceWindow {
  id: string; routeVersionId: string; version: number; lineName: string; stops: RouteStop[];
  description: string | null; latest: boolean; retirementLocked: boolean; status: RecordStatus; retiredAt: string | null;
}
/** Associates a route-version stop with a recurring scheduled time. */
export interface StopTime { routeStopId: string; scheduledTime: string }
/** Defines the fields submitted when creating a weekly timetable. */
export interface CreateWeeklyTimetableRequest {
  routeId: string; routeVersionId?: string; busId: string; driverId: string; weekdays: number[]; stopTimes: StopTime[];
}
/** Defines the fields accepted when updating a weekly timetable. */
export type UpdateWeeklyTimetableRequest = Partial<Omit<CreateWeeklyTimetableRequest, 'routeId'>>;
/** Represents a weekly timetable record returned by the API. */
export interface WeeklyTimetable extends Omit<CreateWeeklyTimetableRequest, 'routeVersionId'>, ServiceWindow {
  id: string; routeVersionId: string; routeVersion: number; routeName: string; needsReview: boolean;
  retirementLocked: boolean; status: RecordStatus; retiredAt: string | null;
}
/** Defines the date range used to generate departures from a timetable. */
export interface GenerateDeparturesRequest { startDate: string; endDate: string }
/** Represents the result of generating departures for one service date. */
export type GenerationResult = { date: string; status: 'generated' | 'existing'; departureId: string }
  | { date: string; status: 'skipped'; reason: string };
/** Summarizes generated, existing, and skipped departures with per-date results. */
export interface GenerateDeparturesResponse { generated: number; existing: number; skipped: number; results: GenerationResult[] }
/** Represents a dated departure stop and its scheduled timestamp. */
export interface DepartureStop { id: string; stopId: string; name: string; position: number; scheduledAt: string }
/** Represents a dated departure record returned by the API. */
export interface Departure extends ServiceWindow {
  id: string; timetableId: string | null; routeId: string; routeVersionId: string; routeVersion: number;
  routeName: string; serviceDate: string; scheduledStartAt: string; scheduledEndAt: string; status: DepartureStatus;
  busId: string | null; driverId: string | null; stops: DepartureStop[];
}
/** Defines the replacement bus and driver identifiers for a departure. */
export interface ReassignDepartureRequest { busId: string; driverId: string }
/** Defines the optional regular seat allocation when publishing a departure. */
export interface PublishDepartureRequest { regularSeats?: number }
/** Defines filters and pagination for schedule record lists. */
export interface ScheduleQuery {
  search: string; status: RecordStatus | 'all'; page: number; pageSize: number;
  companyId?: string; lineId?: string; serviceType?: ServiceType; routeId?: string;
}
/** Defines filters and pagination for dated departure lists. */
export interface DepartureQuery extends Omit<ScheduleQuery, 'status' | 'lineId' | 'serviceType'> {
  status: DepartureStatus | 'all'; startDate?: string; endDate?: string; timetableId?: string;
}
/** Wraps a page of results and its pagination metadata. */
export interface Paginated<T> { items: T[]; page: number; pageSize: number; total: number }
