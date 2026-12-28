import { useMemo,useRef,useState } from 'react';
import { registerEmployeesBatch } from '../ApiRequests/internal/companyRoster';
import type { RosterBatchResult } from '../Models/CompanyRoster';
import { MAX_ROSTER_ROWS,previewRosterWorkbook,readRosterWorkbook,type WorkbookRow } from '../utility/rosterWorkbook';

export function RosterBatchImport({token,companyId,companyName,today,onRegistered,onClose}:{token:string;companyId:string;companyName:string;today:string;onRegistered:()=>void;onClose:()=>void}){
  const [defaultDate,setDefaultDate]=useState(today);
  const [fileName,setFileName]=useState('');
  const [rows,setRows]=useState<WorkbookRow[]>([]);
  const [reading,setReading]=useState(false);
  const [importing,setImporting]=useState(false);
  const [error,setError]=useState('');
  const [results,setResults]=useState<RosterBatchResult['items']>([]);
  const [dragging,setDragging]=useState(false);
  const fileRef=useRef<HTMLInputElement>(null);
  const revision=useRef(0);
  const preview=useMemo(()=>previewRosterWorkbook(rows,defaultDate,today),[rows,defaultDate,today]);
  const resultMap=new Map(results.map(row=>[row.rowNumber,row]));
  const ready=preview.filter(row=>!row.errors.length&&resultMap.get(row.row.rowNumber)?.status!=='registered');
  const invalid=preview.filter(row=>row.errors.length).length;
  const registered=results.filter(row=>row.status==='registered').length;
  const failed=results.filter(row=>row.status==='failed').length;
  const busy=reading||importing;

  async function selectFile(file:File|undefined){
    if(!file||importing)return;
    const current=++revision.current;
    setFileName(file.name);setRows([]);setResults([]);setError('');setReading(true);
    try{const workbook=await readRosterWorkbook(file);if(current===revision.current)setRows(workbook);}
    catch(e){if(current===revision.current)setError(e instanceof Error?e.message:'Unable to read workbook');}
    finally{if(current===revision.current)setReading(false);}
  }
  async function importRows(){
    if(!ready.length||busy)return;
    setImporting(true);setError('');
    try{
      const result=await registerEmployeesBatch(token,companyId,ready.map(item=>item.row));
      setResults(previous=>{
        const merged=new Map(previous.map(item=>[item.rowNumber,item]));
        for(const item of result.items)merged.set(item.rowNumber,item);
        return [...merged.values()].sort((a,b)=>a.rowNumber-b.rowNumber);
      });
      if(result.registered)onRegistered();
    }catch(e){setError(e instanceof Error?e.message:'Batch registration could not be completed');}
    finally{setImporting(false);}
  }
  return <section className="workspace-panel mt-3" aria-labelledby="roster-import-title">
    <div className="line-page-header"><div><h3 id="roster-import-title">Batch register employees</h3><p className="muted">Company: {companyName}</p></div>
      <a className="secondary-button inline-flex items-center" href="/roster-import-template.xlsx" download>Download Excel template</a></div>
    <div className="line-form">
      <label className="max-w-xs">Default start date<input type="date" min={today} value={defaultDate} disabled={importing||results.length>0} onChange={e=>setDefaultDate(e.target.value)}/></label>
      <div className={'roster-upload-box'+(dragging?' roster-upload-dragging':'')}
        onDragOver={e=>{e.preventDefault();if(!busy)setDragging(true);}}
        onDragLeave={()=>setDragging(false)}
        onDrop={e=>{e.preventDefault();setDragging(false);if(!busy)void selectFile(e.dataTransfer.files[0]);}}>
        <input ref={fileRef} id="roster-workbook" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only" disabled={busy} onChange={e=>{void selectFile(e.target.files?.[0]);e.target.value='';}}/>
        <span className="roster-upload-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>
        </span>
        <p className="font-semibold">{fileName||'Choose an Excel workbook or drop it here'}</p>
        <p className="muted">.xlsx · Maximum 5 MB · Up to {MAX_ROSTER_ROWS} employees</p>
        <button type="button" className="secondary-button" disabled={busy} onClick={()=>fileRef.current?.click()}>{fileName?'Choose another file':'Choose Excel file'}</button>
      </div>
      <p className="muted">Use Employee name and Phone number columns. Start date and Last service day are optional; a blank start uses the default above and a blank last day means open-ended enrollment.</p>
    </div>
    {reading&&<p className="muted mt-3" role="status">Reading workbook…</p>}
    {error&&<p className="form-error mt-3" role="alert">{error}</p>}
    {preview.length>0&&<div className="mt-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <strong>{preview.length} employee rows</strong>
        <span className="line-status-active">{registered} registered</span>
        <span className="schedule-state">{ready.length} ready or retryable</span>
        {invalid>0&&<span className="user-status-inactive">{invalid} invalid</span>}
        {failed>0&&<span className="user-status-inactive">{failed} failed on import</span>}
      </div>
      <div className="line-table-wrap roster-import-preview" aria-label="Excel employee preview">
        <table className="line-table"><thead><tr><th>Row</th><th>Employee</th><th>Phone</th><th>Start</th><th>Last service day</th><th>Status</th></tr></thead>
          <tbody>{preview.map(({row,errors})=>{
            const outcome=resultMap.get(row.rowNumber);
            return <tr key={row.rowNumber}><td>{row.rowNumber}</td><td>{row.employeeName||'—'}</td><td>{row.phone||'—'}</td>
              <td>{row.startsOn||'—'}</td><td>{row.lastServiceDay??'Open-ended'}</td><td>
                {outcome?.status==='registered'?<span className="line-status-active">Registered</span>:
                  errors.length||outcome?.error?<span className="text-rose-700">{errors.join(' ')||outcome?.error}</span>:<span className="muted">Ready</span>}</td></tr>;
          })}</tbody>
        </table>
      </div>
      {results.length>0&&<p className="muted mt-3" role="status">{registered} registered or already present. {failed} rejected by the server. Successful employees now appear in the company roster.</p>}
      <p className="muted mt-3">Invalid rows are skipped. Existing enrollment and restriction rules are checked on import.</p>
    </div>}
    <div className="flex flex-wrap gap-2 mt-4">
      <button className="primary-button" disabled={busy||ready.length===0} onClick={()=>void importRows()}>{importing?'Registering employees…':results.length?'Retry remaining valid rows ('+ready.length+')':'Import '+ready.length+' employees'}</button>
      <button className="secondary-button" disabled={importing} onClick={onClose}>{results.length?'Close':'Cancel'}</button>
    </div>
  </section>;
}
