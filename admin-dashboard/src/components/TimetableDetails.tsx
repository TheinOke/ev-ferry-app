/** Displays a weekly timetable, its assigned resources, and scheduled route stops. */
import type { Bus } from '../Models/Bus';
import type { Driver } from '../Models/Driver';
import type { WeeklyTimetable } from '../Models/Schedule';
import { serviceWindowLabel, weekdayText } from '../utility/scheduleFormats';
import { useRouteHistory } from '../utility/useRouteHistory';
import { RouteMap } from './RouteMap';

/** Displays the assigned resources, service window, weekdays, stop times, and matching route version map. */
export function TimetableDetails({ token, timetable, buses, drivers, onClose }: {
  token:string; timetable:WeeklyTimetable; buses:Bus[]; drivers:Driver[]; onClose:()=>void;
}) {
  const history=useRouteHistory(token,timetable.routeId);
  const pattern=history.versions.find(v=>v.routeVersionId===timetable.routeVersionId);
  return <div className="mt-4 grid gap-4">
    {timetable.needsReview&&<p className="form-notice">A newer route version is available. Edit this timetable to review the stops and times before switching.</p>}
    <dl className="line-details">
      <div><dt>Route</dt><dd>{timetable.routeName}</dd></div><div><dt>Route version</dt><dd>Version {timetable.routeVersion}</dd></div>
      <div><dt>Service window (Yangon)</dt><dd>{serviceWindowLabel(timetable)}</dd></div>
      <div><dt>Operating days</dt><dd>{weekdayText(timetable.weekdays)}</dd></div><div><dt>Status</dt><dd className="capitalize">{timetable.status}</dd></div>
      <div><dt>Default bus</dt><dd>{buses.find(b=>b.id===timetable.busId)?.fleetNumber??'Previously assigned bus'}</dd></div>
      <div><dt>Default driver</dt><dd>{drivers.find(d=>d.id===timetable.driverId)?.fullName??'Previously assigned driver'}</dd></div>
    </dl>
    {history.loading&&<p className="muted" role="status">Loading route stops…</p>}
    {history.error&&<div><p className="form-error">{history.error}</p><button className="secondary-button mt-2" onClick={history.retry}>Try again</button></div>}
    <ol className="schedule-stop-list">{timetable.stopTimes.map((time,i)=><li key={time.routeStopId}>
      <span className="schedule-stop-number">{i+1}</span><span className="flex-1">{pattern?.stops.find(s=>s.id===time.routeStopId)?.name??'Stop '+(i+1)}</span>
      <strong className="tabular-nums">{time.scheduledTime}</strong>
    </li>)}</ol>
    {pattern&&<RouteMap stops={pattern.stops}/>}
    <div><button className="secondary-button" onClick={onClose}>Close</button></div>
  </div>;
}
