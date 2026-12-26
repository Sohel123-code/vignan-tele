import React,{useEffect,useRef,useState} from 'react';
import {Download,Upload,Phone,Search,RefreshCw} from 'lucide-react';
import {callingRequest,callingApiConfigured,saveBlob} from '../callingApi';
import {callListColumns} from '../callListFormat';
import {Notice,Loading,Empty} from './Ui';
import './calling.css';

const hidden=['student_id','student_name','parent_name','attendance','marks'];
const ready=row=>row.status!=='rejected';

function StudentList({list,onCall,canCall}){
  const [search,setSearch]=useState('');
  const rows=list.calling_upload_rows;
  const shown=rows.filter(r=>`${r.student_name} ${r.student_id} ${r.parent_name} ${r.parent_phone||''}`.toLowerCase().includes(search.trim().toLowerCase()));
  const callable=new Set(rows.filter(ready).map(r=>r.parent_phone)).size;
  return <>
    <div className="call-metrics">{[['Students',rows.length],['Parent numbers',callable],['Need fixing',rows.filter(r=>!ready(r)).length]].map(([title,value])=><div key={title}><span>{title}</span><strong>{value}</strong></div>)}</div>
    <label className="college-search call-search"><Search size={17}/><input aria-label="Search students" placeholder="Search by student, roll number, parent or phone" value={search} onChange={e=>setSearch(e.target.value)}/></label>
    <div className="call-table-wrap"><table className="call-students"><thead><tr>{['Student','Parent / guardian','Phone','Attendance','Marks','Status','Call'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{shown.map(r=>{const extra=Object.entries(r.details).filter(([key,value])=>value&&!hidden.includes(key));return <tr key={r.id}>
        <td><b>{r.student_name||'—'}</b><small>{r.student_id}</small></td>
        <td>{r.parent_name||'—'}{extra.length>0&&<small>{extra.map(([,value])=>value).join(' · ')}</small>}</td>
        <td className="call-number">{r.parent_phone||r.phone_as_entered||'—'}</td>
        <td>{r.details.attendance||'—'}</td><td>{r.details.marks||'—'}</td>
        <td><span className={`call-status ${ready(r)?'completed':'failed'}`}>{ready(r)?'Saved':'Needs fixing'}</span>{!ready(r)&&<small className="call-error">{r.reason}</small>}</td>
        <td>{r.contact_id?<><button className="btn-secondary" aria-label={`Call parent of ${r.student_name}`} disabled={!canCall||r.calling_contacts?.call_status==='calling'} onClick={()=>onCall(r)}><Phone size={14}/> {r.calling_contacts?.call_status==='calling'?'Calling...':'Call'}</button>{r.calling_contacts&&!['pending','calling'].includes(r.calling_contacts.call_status)&&<small>{r.calling_contacts.call_status.replaceAll('_',' ')}</small>}{r.calling_contacts?.last_error&&<small className="call-error">{r.calling_contacts.last_error}</small>}</>:'—'}</td></tr>;})}</tbody></table></div>
    {!shown.length&&<p className="empty-copy">No matching students.</p>}
  </>;
}

export default function Calling({section,onSaved}){
  const [lists,setLists]=useState([]),[selected,setSelected]=useState(''),[list,setList]=useState(null);
  const [loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
  const [file,setFile]=useState(null),input=useRef(null),pending=useRef(false);
  const [setup,setSetup]=useState(null),[refresh,setRefresh]=useState(0),[language,setLanguage]=useState('');
  useEffect(()=>{let active=true;
    if(callingApiConfigured)callingRequest('/calling/config').then(value=>{if(active)setSetup(value);}).catch(()=>{});
    return()=>{active=false;};
  },[retry]);
  useEffect(()=>{let active=true;setError('');
    if(!callingApiConfigured){setLoading(false);return;}
    callingRequest(`/calling/lists?section_id=${section.id}`).then(found=>{if(active){setLists(found);setSelected(id=>found.some(l=>l.id===id)?id:found[0]?.id||'');}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[section.id,retry]);
  useEffect(()=>{let active=true;setList(null);
    if(!selected)return;
    callingRequest(`/calling/lists/${selected}`).then(found=>{if(active)setList(found);}).catch(e=>{if(active)setError(e.message);});
    return()=>{active=false;};
  },[selected,retry]);
  // Refresh the statuses while a call is running.
  const calling=list?.calling_upload_rows.some(r=>r.calling_contacts?.call_status==='calling');
  useEffect(()=>{if(!calling)return;let active=true;
    const timer=setTimeout(()=>{callingRequest(`/calling/lists/${selected}`).then(found=>{if(active)setList(found);}).catch(()=>{}).finally(()=>{if(active)setRefresh(n=>n+1);});},4000);
    return()=>{active=false;clearTimeout(timer);};
  },[calling,selected,refresh]);
  async function run(fn){if(pending.current)return;pending.current=true;setBusy(true);setError('');setMessage('');try{await fn();}catch(e){setError(e.message);}finally{pending.current=false;setBusy(false);}}
  function call(row){
    if(!window.confirm(`Place a real phone call to ${row.parent_name} (parent of ${row.student_name}) on ${row.parent_phone}?`))return;
    run(async()=>{
      try{await callingRequest('/calling/call',{method:'POST',body:{contact_id:row.contact_id,...(language&&{language})}});setMessage(`Calling ${row.parent_name}. The feedback will appear in the Feedback tab after the call.`);}
      finally{setList(await callingRequest(`/calling/lists/${selected}`));}
    });
  }
  function submit(e){e.preventDefault();run(async()=>{
    const form=new FormData();form.append('section_id',section.id);form.append('file',file);
    const r=await callingRequest('/calling/import',{method:'POST',body:form});
    setFile(null);if(input.current)input.current.value='';
    setSelected(r.upload_id);setRetry(n=>n+1);onSaved?.();
    if(r.students_error)setError(r.students_error);
    else setMessage(`File saved. ${r.students_saved} new students added to this section.`);
  });}
  if(!callingApiConfigured)return <div className="college-panel"><Empty title="Connect the calling backend"><p>Add VITE_API_URL to the frontend environment, then rebuild.</p></Empty></div>;
  return <div className="calling-module college-panel">
    <div className="panel-heading-row"><h2><Phone size={20}/> Calling</h2><button className="btn-secondary" disabled={busy} onClick={()=>run(async()=>saveBlob(await callingRequest('/calling/sample',{blob:true}),'parent-call-list.xlsx'))}><Download size={15}/> Excel format</button></div>
    <form className="call-import" onSubmit={submit}>
      <label htmlFor="list-file">Excel file (.xlsx or .xls, up to 2 MB)</label>
      <div><input ref={input} id="list-file" type="file" accept=".xlsx,.xls" disabled={busy} onChange={e=>setFile(e.target.files?.[0]||null)}/><button className="btn-primary" disabled={busy||!file}><Upload size={16}/> {busy?'Saving...':'Upload and save'}</button></div>
      <p className="calling-caption">Required headings: {callListColumns.filter(c=>c.required).map(c=>c.key).join(', ')}.</p>
    </form>
    <Notice error={error} message={message}/>
    {error&&<button className="btn-secondary" onClick={()=>setRetry(n=>n+1)}><RefreshCw size={15}/> Retry</button>}
    {loading?<Loading text="Loading students..."/>:!lists.length?!error&&<Empty title="No students uploaded"><p>Upload an Excel file to see the students here.</p></Empty>:<>
      <label className="call-list-picker">Uploaded file<select value={selected} onChange={e=>setSelected(e.target.value)}>{lists.map(l=><option key={l.id} value={l.id}>{l.file_name} · {l.total_rows} rows · {new Date(l.created_at).toLocaleString('en-IN')}</option>)}</select></label>
      <label className="call-list-picker">Call language<select value={language} onChange={e=>setLanguage(e.target.value)}><option value="">Ask the parent (English or Telugu)</option><option>English</option><option>Telugu</option><option>Hindi</option></select></label>
      {list?<StudentList key={list.id} list={list} onCall={call} canCall={Boolean(setup?.ready)&&!busy}/>:!error&&<Loading text="Loading students..."/>}
    </>}
    {setup&&!setup.ready&&<div className="call-controls"><p className="calling-caption">The Call buttons are disabled until this is set up:</p><ul className="calling-caption">{setup.missing?.map(item=><li key={item}>{item}</li>)}</ul><button className="btn-secondary" onClick={()=>setRetry(n=>n+1)}><RefreshCw size={15}/> Check again</button></div>}
  </div>;
}
