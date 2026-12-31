import React,{useEffect,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {fetchCallFeedback} from '../supabaseData';
import {Notice,Loading} from './Ui';
import './calling.css';

const when=value=>new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(value));
// Siblings share one call, so a parent can have more than one student.
const students=contact=>{const names=[...new Set((contact.calling_upload_rows||[]).map(r=>r.student_name).filter(Boolean))];return names.join(', ')||contact.extra?.student_name||'Student';};

export default function CallFeedback({sectionId}){
  const [items,setItems]=useState([]),[busy,setBusy]=useState(true),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  useEffect(()=>{let active=true;setBusy(true);setError('');
    fetchCallFeedback(sectionId).then(data=>{if(active)setItems(data);}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setBusy(false);});
    return()=>{active=false;};
  },[sectionId,retry]);
  return <div className="college-panel call-feedback"><div className="panel-heading-row"><h2>Call feedback</h2><button className="btn-secondary" disabled={busy} onClick={()=>setRetry(n=>n+1)}><RefreshCw size={15}/> Refresh</button></div>
    <Notice error={error}/>
    {busy?<Loading text="Loading call feedback..."/>:!error&&(items.length?<div className="feedback-list">{items.map(item=>{const contact=item.calling_contacts,answers=(item.answers||[]).filter(a=>a.answered);return <article className="feedback-item" key={item.id}>
      <div className="feedback-item-header"><b>{students(contact)}</b><span>{item.sentiment&&<span className={`call-status ${item.sentiment}`}>{item.sentiment}</span>}{item.rating!=null&&<span className="call-status">{item.rating} / 5</span>}</span></div>
      <p>{item.summary||'No summary recorded.'}</p>
      <small>{contact.name||'Parent'} · {contact.phone} · {when(item.created_at)}{item.calling_calls?.duration_seconds!=null&&` · ${item.calling_calls.duration_seconds} seconds`}</small>
      {(answers.length>0||item.transcript)&&<details><summary>Call details</summary>{answers.map((a,i)=><p key={i}><b>{a.question}</b><br/>{String(a.answer)}</p>)}{item.transcript&&<pre>{item.transcript}</pre>}</details>}
      {/^https:\/\//i.test(item.recording_url||'')&&<a href={item.recording_url} target="_blank" rel="noopener noreferrer">Open recording</a>}
    </article>;})}</div>:<p className="empty-copy">No call feedback yet. It will appear here after parents are called.</p>)}
  </div>;
}
