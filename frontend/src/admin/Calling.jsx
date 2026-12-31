import React,{useEffect,useRef,useState} from 'react';
import {Download,Upload,Phone,PhoneCall,Search,RefreshCw} from 'lucide-react';
import {callingRequest,callingApiConfigured,saveBlob} from '../callingApi';
import {callListColumns} from '../callListFormat';
import {Notice,Loading,Empty} from './Ui';
import CallQuestions from './CallQuestions';
import './calling.css';

const statusClass={completed:'completed',failed:'failed',no_answer:'failed',do_not_call:'failed'};

function StudentList({students,onCall,canCall}){
  const [search,setSearch]=useState('');
  const shown=students.filter(s=>`${s.student_name} ${s.student_id} ${s.parent_name} ${s.phone}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <div className="call-metrics">{[['Students',students.length],['Parent numbers',new Set(students.map(s=>s.phone.slice(-10))).size],['Feedback received',students.filter(s=>s.call_status==='completed').length]].map(([title,value])=><div key={title}><span>{title}</span><strong>{value}</strong></div>)}</div>
    <label className="college-search call-search"><Search size={17}/><input aria-label="Search students" placeholder="Search by student, roll number, parent or phone" value={search} onChange={e=>setSearch(e.target.value)}/></label>
    <div className="call-table-wrap"><table className="call-students"><thead><tr>{['Student','Parent / guardian','Phone','Attendance','Marks','Status','Call'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{shown.map(s=><tr key={s.id}>
        <td><b>{s.student_name}</b><small>{s.student_id}</small></td>
        <td>{s.parent_name}</td>
        <td className="call-number">{s.phone}</td>
        <td>{s.attendance??'—'}</td><td>{s.marks??'—'}</td>
        <td>{s.call_status?<span className={`call-status ${statusClass[s.call_status]||''}`}>{s.call_status.replaceAll('_',' ')}</span>:'Not called'}{s.last_error&&<small className="call-error">{s.last_error}</small>}</td>
        <td><button className="btn-secondary" aria-label={`Call parent of ${s.student_name}`} disabled={!canCall||s.call_status==='calling'||s.call_status==='do_not_call'} onClick={()=>onCall(s)}><Phone size={14}/> {s.call_status==='calling'?'Calling...':'Call'}</button></td></tr>)}</tbody></table></div>
    {!shown.length&&<p className="empty-copy">No matching students.</p>}
  </>;
}

export default function Calling({section,onSaved}){
  const [students,setStudents]=useState([]);
  const [loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
  const [file,setFile]=useState(null),input=useRef(null),pending=useRef(false);
  const [setup,setSetup]=useState(null),[refresh,setRefresh]=useState(0),[language,setLanguage]=useState('');
  const [skipDone,setSkipDone]=useState(false);
  const path=`/calling/students?section_id=${section.id}`;
  useEffect(()=>{let active=true;
    if(callingApiConfigured)callingRequest('/calling/config').then(value=>{if(active)setSetup(value);}).catch(()=>{});
    return()=>{active=false;};
  },[retry]);
  useEffect(()=>{let active=true;setError('');
    if(!callingApiConfigured){setLoading(false);return;}
    callingRequest(path).then(found=>{if(active)setStudents(found);}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[path,retry]);
  // Refresh the statuses while a call is running.
  const calling=students.some(s=>s.call_status==='calling');
  useEffect(()=>{if(!calling)return;let active=true;
    const timer=setTimeout(()=>{callingRequest(path).then(found=>{if(active)setStudents(found);}).catch(()=>{}).finally(()=>{if(active)setRefresh(n=>n+1);});},4000);
    return()=>{active=false;clearTimeout(timer);};
  },[calling,path,refresh]);
  async function run(fn){if(pending.current)return;pending.current=true;setBusy(true);setError('');setMessage('');try{await fn();}catch(e){setError(e.message);}finally{pending.current=false;setBusy(false);}}
  function call(student){
    if(!window.confirm(`Place a real phone call to ${student.parent_name} (parent of ${student.student_name}) on ${student.phone}?`))return;
    run(async()=>{
      try{await callingRequest('/calling/call',{method:'POST',body:{student_id:student.id,...(language&&{language})}});setMessage(`Calling ${student.parent_name}. The feedback will appear in the Feedback tab after the call.`);}
      finally{setStudents(await callingRequest(path));}
    });
  }
  // One entry per parent number, leaving out those who cannot or need not be called.
  const waiting=new Set(students.filter(s=>!['calling','do_not_call',...(skipDone?['completed']:[])].includes(s.call_status)).map(s=>s.phone.slice(-10))).size;
  function callAll(){
    if(!window.confirm(`Place real phone calls to ${waiting} parent number${waiting===1?'':'s'} at the same time?`))return;
    run(async()=>{
      try{
        const r=await callingRequest('/calling/call-all',{method:'POST',body:{section_id:section.id,skip_completed:skipDone,...(language&&{language})}});
        const text=`Calling ${r.started} of ${r.total} parents.`;
        if(r.failed.length)setError(`${text} Not started: ${r.failed.slice(0,5).map(f=>`${f.parent} (${f.error})`).join(', ')}${r.failed.length>5?` and ${r.failed.length-5} more`:''}.`);
        else setMessage(`${text} Feedback will appear in the Feedback tab after each call.`);
      }finally{setStudents(await callingRequest(path));}
    });
  }
  function submit(e){e.preventDefault();run(async()=>{
    const form=new FormData();form.append('section_id',section.id);form.append('file',file);
    const r=await callingRequest('/calling/import',{method:'POST',body:form});
    setFile(null);if(input.current)input.current.value='';
    setRetry(n=>n+1);onSaved?.();
    const skipped=r.rejected?.length?` Not added: ${r.rejected.slice(0,5).map(x=>`row ${x.row} (${x.reason})`).join(', ')}${r.rejected.length>5?` and ${r.rejected.length-5} more`:''}.`:'';
    if(r.students_error)setError(r.students_error);
    else setMessage(`File saved. ${r.students_saved} new students added to this section.${skipped}`);
  });}
  if(!callingApiConfigured)return <div className="college-panel"><Empty title="Connect the calling backend"><p>Add VITE_API_URL to the frontend environment, then rebuild.</p></Empty></div>;
  return <div className="calling-module college-panel">
    <div className="panel-heading-row"><h2><Phone size={20}/> Calling</h2><button className="btn-secondary" disabled={busy} onClick={()=>run(async()=>saveBlob(await callingRequest('/calling/sample',{blob:true}),'parent-call-list.xlsx'))}><Download size={15}/> Excel format</button></div>
    <Notice error={error} message={message}/>
    {error&&<button className="btn-secondary" onClick={()=>setRetry(n=>n+1)}><RefreshCw size={15}/> Retry</button>}
    <CallQuestions sectionId={section.id}/>
    <label className="call-list-picker">Call language<select value={language} onChange={e=>setLanguage(e.target.value)}><option value="">Ask the parent (English or Telugu)</option><option>English</option><option>Telugu</option><option>Hindi</option></select></label>
    {students.length>0&&<div className="call-all"><button className="btn-primary" disabled={!setup?.ready||busy||!waiting} onClick={callAll}><PhoneCall size={16}/> Call all parents ({waiting})</button><label><input type="checkbox" checked={skipDone} onChange={e=>setSkipDone(e.target.checked)} disabled={busy}/> Skip parents who already gave feedback</label></div>}
    {loading?<Loading text="Loading students..."/>:students.length?<StudentList students={students} onCall={call} canCall={Boolean(setup?.ready)&&!busy}/>:!error&&<Empty title="No students in this section"><p>Add them in the Students tab, or upload an Excel file below.</p></Empty>}
    <form className="call-import" onSubmit={submit}>
      <label htmlFor="list-file">Add students from Excel (.xlsx or .xls, up to 2 MB)</label>
      <div><input ref={input} id="list-file" type="file" accept=".xlsx,.xls" disabled={busy} onChange={e=>setFile(e.target.files?.[0]||null)}/><button className="btn-primary" disabled={busy||!file}><Upload size={16}/> {busy?'Saving...':'Upload and save'}</button></div>
      <p className="calling-caption">Only needed for students not listed above. Required headings: {callListColumns.filter(c=>c.required).map(c=>c.key).join(', ')}.</p>
    </form>
    {setup&&!setup.ready&&<div className="call-controls"><p className="calling-caption">The Call buttons are disabled until this is set up:</p><ul className="calling-caption">{setup.missing?.map(item=><li key={item}>{item}</li>)}</ul><button className="btn-secondary" onClick={()=>setRetry(n=>n+1)}><RefreshCw size={15}/> Check again</button></div>}
  </div>;
}
