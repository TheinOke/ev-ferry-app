/** Generates departures from a weekly timetable and displays the per-date generation results. */
import { useState, type FormEvent } from 'react';
import { generateDepartures } from '../ApiRequests/internal/schedules';
import type { GenerateDeparturesResponse, WeeklyTimetable } from '../Models/Schedule';
import { getAuthErrorMessage } from '../utility/accountAccess';
import { localDate, serviceWindowBounds, serviceWindowLabel } from '../utility/scheduleFormats';

/** Renders a date-range form and the generation summary and results for the selected timetable. */
export function GenerateDeparturesForm({ token, timetable, onGenerated, onViewDeparture, onClose }: {
  token:string; timetable:WeeklyTimetable; onGenerated:()=>void; onViewDeparture:(id:string)=>void; onClose:()=>void;
}) {
  const [startDate,setStartDate]=useState(localDate());
  const [endDate,setEndDate]=useState(localDate(new Date(Date.now()+6*86400000)));
  const [result,setResult]=useState<GenerateDeparturesResponse|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const configured=!!serviceWindowBounds(timetable);
  const validRange=!!startDate&&!!endDate&&endDate>=startDate&&Date.parse(endDate)-Date.parse(startDate)<=365*86400000;
  const valid=configured&&validRange;
  /** Validates the date range, requests departure generation, and reports its results. */
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();if(!valid||busy)return;
    setBusy(true);setError('');setResult(null);
    try {setResult(await generateDepartures(token,timetable.id,{startDate,endDate}));onGenerated();}
    catch(reason){setError(getAuthErrorMessage(reason));}
    finally{setBusy(false);}
  }
  return <div className="mt-3 grid gap-4">
    <p className="muted">{timetable.routeName} · Version {timetable.routeVersion} · {serviceWindowLabel(timetable)}. Generate draft departures for a selected date range. Existing dates and conflicts will be reported.</p>
    {!configured&&<p className="form-error">Configure the route service window and review its timetable before generating departures.</p>}
    {timetable.needsReview&&<p className="form-notice">A newer route version is available. Generation uses version {timetable.routeVersion} until you review and switch the timetable.</p>}
    {error&&<p className="form-error" role="alert">{error}</p>}
    <form className="line-form" onSubmit={submit} aria-busy={busy}>
      <div className="line-form-fields"><label>Start date<input type="date" required value={startDate} disabled={busy} onChange={e=>setStartDate(e.target.value)}/></label>
      <label>End date<input type="date" required min={startDate} value={endDate} disabled={busy} onChange={e=>setEndDate(e.target.value)}/></label></div>
      {!validRange&&<p className="form-error">Choose an ordered date range of up to 366 calendar days.</p>}
      <div className="flex gap-2"><button className="primary-button" disabled={busy||!valid}>{busy?'Generating…':'Generate departures'}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Close</button></div>
    </form>
    {result&&<section aria-label="Generation results">
      <div className="schedule-summary" role="status">
        <div><strong>{result.generated}</strong><span>Generated</span></div>
        <div><strong>{result.existing}</strong><span>Already exists</span></div>
        <div><strong>{result.skipped}</strong><span>Skipped</span></div>
      </div>
      <div className="line-table-wrap"><table className="line-table"><thead><tr><th>Date</th><th>Result</th><th>Details</th></tr></thead>
        <tbody>{result.results.map(item=><tr key={item.date}><td>{item.date}</td><td className="capitalize">{item.status}</td><td>{item.status==='skipped'?item.reason:
          <button className="schedule-link" onClick={()=>onViewDeparture(item.departureId)}>View departure</button>}</td></tr>)}</tbody>
      </table></div>
    </section>}
  </div>;
}
