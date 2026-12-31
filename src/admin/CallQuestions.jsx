import React,{useEffect,useRef,useState} from 'react';
import {Plus} from 'lucide-react';
import {callingRequest} from '../callingApi';
import {useDeleteConfirm} from './ConfirmDelete';
import {Notice,Loading,CardMenu} from './Ui';

// The questions for this section. The agent asks them, in this order, in every call.
export default function CallQuestions({sectionId}){
  const [items,setItems]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  const [text,setText]=useState(''),[editing,setEditing]=useState(null),[busy,setBusy]=useState(false),pending=useRef(false);
  useEffect(()=>{let active=true;setError('');
    callingRequest(`/calling/questions?section_id=${sectionId}`).then(found=>{if(active)setItems(found);}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[sectionId,retry]);
  const [confirmDelete,deleteDialog]=useDeleteConfirm();
  async function run(fn){if(pending.current)return;pending.current=true;setBusy(true);setError('');try{await fn();}catch(e){setError(e.message);}finally{pending.current=false;setBusy(false);}}
  function add(e){e.preventDefault();if(!text.trim())return;run(async()=>{
    const saved=await callingRequest('/calling/questions',{method:'POST',body:{section_id:sectionId,question_text:text}});
    setItems(list=>[...list,saved]);setText('');
  });}
  function save(e){e.preventDefault();if(!editing.question_text.trim())return;run(async()=>{
    const saved=await callingRequest(`/calling/questions/${editing.id}`,{method:'PUT',body:{section_id:sectionId,question_text:editing.question_text}});
    setItems(list=>list.map(q=>q.id===saved.id?saved:q));setEditing(null);
  });}
  async function remove(item){if(!await confirmDelete(`Delete the question "${item.question_text}"?`))return;run(async()=>{
    await callingRequest(`/calling/questions/${item.id}?section_id=${sectionId}`,{method:'DELETE'});
    setItems(list=>list.filter(q=>q.id!==item.id));
  });}
  return <section className="call-questions" aria-label="Call questions">
    <h3>Questions to ask in the call</h3>
    <p className="calling-caption">Asked in this order in calls to this section. Edit, delete or add any of them. The call always ends by asking for any other concern or suggestion.</p>
    <Notice error={error}/>{error&&<button className="btn-secondary" onClick={()=>setRetry(n=>n+1)}>Reload questions</button>}
    {loading?<Loading text="Loading questions..."/>:items.length?<ol>{items.map(q=><li key={q.id}>{editing?.id===q.id
      ?<form className="question-edit" onSubmit={save}><input aria-label="Edit question" value={editing.question_text} onChange={e=>setEditing({...editing,question_text:e.target.value})} maxLength={500} disabled={busy}/><button className="btn-primary" disabled={busy}>Save</button><button type="button" className="btn-secondary" disabled={busy} onClick={()=>setEditing(null)}>Cancel</button></form>
      :<div><span>{q.question_text}</span><CardMenu label={`Options for question: ${q.question_text}`} editLabel={`Edit question: ${q.question_text}`} deleteLabel={`Delete question: ${q.question_text}`} disabled={busy} onEdit={()=>setEditing(q)} onDelete={()=>remove(q)}/></div>}</li>)}</ol>:!error&&<p className="empty-copy">No questions saved. Calls will only ask for concerns and suggestions.</p>}
    <form className="question-add" onSubmit={add}><input aria-label="New question" placeholder="e.g. Is the Wi-Fi in the campus working well?" value={text} onChange={e=>setText(e.target.value)} maxLength={500} disabled={busy}/><button className="btn-primary" disabled={busy||!text.trim()}><Plus size={16}/> Add question</button></form>
    {deleteDialog}
  </section>;
}
