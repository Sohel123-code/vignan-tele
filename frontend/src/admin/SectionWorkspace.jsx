import React,{useCallback,useEffect,useRef,useState} from 'react';
import {ArrowRight,Users,MessageSquareText,History,Upload,Download,Plus,Check,RefreshCw,FileSpreadsheet,Phone,Eye} from 'lucide-react';
import {fetchStudents,addStudents,fetchFeedback,addFeedback,updateFeedbackStatus,updateStudent,deleteStudent,deleteFeedback,fetchSectionHistory,fetchSectionCampaigns,saveSectionCampaign} from '../supabaseData';
import {newDraft,questionDefaults,buildCampaign} from '../workflow';
import {download,toCSV} from '../data';
import {Notice,Loading,Empty,CardMenu} from './Ui';
import StudentTable from './StudentTable';
import CampaignWizard,{UploadStudents} from './Wizard';
import Dialog from './Dialog';
import EditDialog from './EditDialog';
import {useDeleteConfirm} from './ConfirmDelete';
import Calling from './Calling';
import CallFeedback from './CallFeedback';

const displayDate=value=>new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(value));
export function SectionHistory({sectionId,revision}) {
  const [items,setItems]=useState([]),[hasMore,setHasMore]=useState(false),[busy,setBusy]=useState(true),[error,setError]=useState('');
  const [page,setPage]=useState(0),[retry,setRetry]=useState(0);
  const generation=useRef(0);
  useEffect(()=>{
    const token=++generation.current;setBusy(true);setError('');setItems([]);setHasMore(false);setPage(0);
    fetchSectionHistory(sectionId,0).then(result=>{if(token===generation.current){setItems(result.items);setHasMore(result.hasMore);}}).catch(e=>{if(token===generation.current)setError(e.message);}).finally(()=>{if(token===generation.current)setBusy(false);});
    return()=>{generation.current++;};
  },[sectionId,revision,retry]);
  async function more(){
    const token=generation.current;setBusy(true);setError('');
    try{const result=await fetchSectionHistory(sectionId,page+1);if(token===generation.current){setItems(prev=>[...prev,...result.items.filter(e=>!prev.some(p=>p.id===e.id))]);setPage(p=>p+1);setHasMore(result.hasMore);}}
    catch(e){if(token===generation.current)setError(e.message);}
    finally{if(token===generation.current)setBusy(false);}
  }
  return <aside className="section-history" aria-label="Section history"><div className="history-heading"><h2><History size={19}/> Section history</h2><button className="icon-button" aria-label="Refresh section history" disabled={busy} onClick={()=>setRetry(r=>r+1)}><RefreshCw size={16}/></button></div><p className="history-caption">All saved activity, newest first.</p><Notice error={error}/>{busy&&!items.length?<Loading text="Loading history..."/>:!error&&!items.length?<div className="history-empty">No saved activity yet.</div>:null}<ol className="history-timeline">{items.map(item=><li key={item.id}><span className={`history-dot ${item.kind}`}/><div><b>{item.description}</b><time dateTime={item.created_at}>{displayDate(item.created_at)}</time></div></li>)}</ol>{hasMore&&<button className="btn-secondary history-more" disabled={busy} onClick={more}>{busy?'Loading...':'Load older activity'}</button>}</aside>;
}
function FeedbackPanel({sectionId,students,onSaved}) {
  const [list,setList]=useState([]),[busy,setBusy]=useState(true),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  const [form,setForm]=useState(false),[studentId,setStudentId]=useState(''),[type,setType]=useState('Academic'),[content,setContent]=useState(''),[saving,setSaving]=useState(false),[changing,setChanging]=useState(null),[message,setMessage]=useState('');
  useEffect(()=>{let active=true;setBusy(true);setError('');fetchFeedback(sectionId).then(data=>{if(active)setList(data);}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setBusy(false);});return()=>{active=false;};},[sectionId,retry]);
  async function submit(e){e.preventDefault();if(saving||!content.trim())return;setSaving(true);setError('');setMessage('');
    try{await addFeedback(sectionId,studentId,type,content);setContent('');setForm(false);setMessage('Feedback saved.');setRetry(r=>r+1);onSaved();}catch(e){setError(e.message);}finally{setSaving(false);}}
  async function change(id,status){setChanging(id);setError('');try{const updated=await updateFeedbackStatus(id,status);setList(prev=>prev.map(f=>f.id===id?{...f,...updated}:f));onSaved();}catch(e){setError(e.message);}finally{setChanging(null);}}
  const [confirmDelete,deleteDialog]=useDeleteConfirm();
  async function removeFeedback(item){
    if(!await confirmDelete('Delete this feedback?'))return;
    setChanging(item.id);setError('');setMessage('');
    try{await deleteFeedback(item.id);setList(prev=>prev.filter(f=>f.id!==item.id));onSaved();}catch(e){setError(e.message);}finally{setChanging(null);}
  }
  return <div className="college-panel"><div className="panel-heading-row"><h2>Feedback</h2><button className="btn-secondary" onClick={()=>setForm(!form)} disabled={saving}>{form?'Cancel':<><Plus size={16}/> Add feedback</>}</button></div><Notice error={error} message={message}/>{error&&<button className="btn-secondary" onClick={()=>setRetry(r=>r+1)}>Retry loading</button>}{form&&<form className="college-form feedback-form" onSubmit={submit}><label htmlFor="feedback-student">Student</label><select id="feedback-student" value={studentId} onChange={e=>setStudentId(e.target.value)} disabled={saving}><option value="">General section feedback</option>{students.map(s=><option key={s.id} value={s.id}>{s.student_name} / {s.student_id}</option>)}</select><label htmlFor="feedback-topic">Topic</label><select id="feedback-topic" value={type} onChange={e=>setType(e.target.value)} disabled={saving}>{['Academic','Hostel','Transport','Infrastructure','Other'].map(t=><option key={t}>{t}</option>)}</select><label htmlFor="feedback-content">Feedback</label><textarea id="feedback-content" value={content} onChange={e=>setContent(e.target.value)} maxLength={3000} rows={4} required disabled={saving}/><button className="btn-primary" disabled={saving||!content.trim()}>{saving?'Saving...':'Save feedback'}</button></form>}{busy?<Loading/>:list.length?<div className="feedback-list">{list.map(f=><article className="feedback-item" key={f.id}><div className="feedback-item-header"><b>{f.feedback_type}</b><div className="feedback-item-corner"><span className={`status-pill ${f.status}`}>{f.status}</span><CardMenu label={`Options for ${f.feedback_type} feedback`} deleteLabel="Delete" disabled={changing!==null} onDelete={()=>removeFeedback(f)}/></div></div><p>{f.content}</p><small>{f.students?`${f.students.student_name} / `:''}{displayDate(f.created_at)}</small><div className="feedback-item-actions">{f.status!=='resolved'&&<button className="btn-secondary" disabled={changing!==null} onClick={()=>change(f.id,f.status==='pending'?'reviewed':'resolved')}>{changing===f.id?'Saving...':f.status==='pending'?'Mark reviewed':'Mark resolved'}</button>}</div></article>)}</div>:!error&&<p className="empty-copy">No feedback recorded yet.</p>}{deleteDialog}</div>;
}
const studentFields=[{name:'student_id',label:'Student ID'},{name:'student_name',label:'Student name'},{name:'parent_name',label:'Parent name'},{name:'phone',label:'Parent phone'},
  {name:'attendance',label:'Attendance %',required:false},{name:'marks',label:'Marks %',required:false},{name:'language',label:'Language',options:['English','Telugu']},{name:'feedback_topic',label:'Topic',options:['Class','Hostel','Bus']}];
function StudentsPanel({section,students,onSaved}) {
  const [upload,setUpload]=useState(false),[draft,setDraft]=useState(()=>({...newDraft(),type:''}));
  const [saving,setSaving]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  async function save(){if(saving||!draft.confirmed)return;setSaving(true);setError('');
    // IDs already in this section are updated, using the saved spelling of the ID.
    const saved=new Map(students.map(s=>[s.student_id.toLowerCase(),s.student_id]));
    const rows=draft.students.map(s=>({...s,student_id:saved.get(s.student_id.toLowerCase())||s.student_id}));
    const existing=rows.filter(s=>saved.has(s.student_id.toLowerCase())).map(s=>s.student_id);
    if(existing.length&&!window.confirm(`${existing.length} student ID(s) are already in this section (${existing.slice(0,8).join(', ')}${existing.length>8?', ...':''}). Replace their saved details with the details in this file?`)){setSaving(false);return;}
    try{await (existing.length?addStudents(section.id,rows,{replace:true}):addStudents(section.id,rows));setUpload(false);setDraft({...newDraft(),type:''});setMessage(existing.length?`Student list saved. ${rows.length-existing.length} added, ${existing.length} updated.`:'Student list saved.');onSaved();}catch(e){setError(e.message);}finally{setSaving(false);}}
  const [editing,setEditing]=useState(null);
  const [confirmDelete,deleteDialog]=useDeleteConfirm();
  async function removeStudent(student){
    if(!await confirmDelete(`Delete ${student.student_name} (${student.student_id}) from this section?`))return;
    setError('');setMessage('');
    try{await deleteStudent(student.id);setMessage(`${student.student_name} deleted.`);onSaved();}catch(e){setError(e.message);}
  }
  async function saveStudent(values){await updateStudent(editing.id,values);setError('');setMessage('Student updated.');onSaved();}
  return <div className="students-panel"><div className="panel-heading-row"><h2>Students <span className="count-pill">{students.length}</span></h2><div className="inline-actions"><button className="btn-secondary" disabled={!students.length} onClick={()=>download(`section-${section.name}-students.csv`,toCSV(students))}><Download size={16}/> Export</button><button className="btn-primary" onClick={()=>setUpload(!upload)} disabled={saving}><Upload size={16}/>{upload?'Close upload':'Upload students'}</button></div></div><Notice error={error} message={message}/>{upload&&<fieldset className="upload-fieldset" disabled={saving}><UploadStudents draft={draft} setDraft={setDraft} disabled={saving}/><div className="panel-action-row"><span>Students with an ID already in this section are updated, after you confirm.</span><button className="btn-primary" disabled={saving||!draft.confirmed} onClick={save}>{saving?'Saving...':'Save students to section'}</button></div></fieldset>}<div className="college-panel no-pad">{students.length?<StudentTable students={students.map(r=>({...r,attendance:r.attendance==null?'':String(r.attendance),marks:r.marks==null?'':String(r.marks)}))} onEditRow={setEditing} onDeleteRow={removeStudent}/>:<Empty title="No students yet"><p>Upload a CSV or Excel student list.</p></Empty>}</div>{deleteDialog}{editing&&<EditDialog title="Edit student" fields={studentFields} initial={editing} onSave={saveStudent} onClose={()=>setEditing(null)}/>}</div>;
}
export function CampaignDetail({campaign}) {
  const [tab,setTab]=useState('Students');
  return <><div className="panel-heading-row"><h2>{campaign.name}</h2><span className="status-pill">Prepared</span></div><p>{campaign.type} / {campaign.students.length} students</p><ol className="detail-questions">{campaign.questions.map((q,i)=><li key={i}>{q}</li>)}</ol><div className="section-tabs" role="tablist" aria-label="Prepared communication">{['Students','Call history'].map(t=><button role="tab" aria-selected={tab===t} onClick={()=>setTab(t)} key={t}>{t}</button>)}</div>{tab==='Students'?<StudentTable students={campaign.students}/>:<p className="empty-copy">No calls yet.</p>}<div className="panel-action-row"><span>This saved setup does not place calls. Open Calling to create a campaign.</span><button className="btn-primary" disabled><Phone size={16}/> Start calling</button></div></>;
}
export default function SectionWorkspace({section,branch,year,activeTab='overview',onTabChange}) {
  const [students,setStudents]=useState([]),[campaigns,setCampaigns]=useState([]),[busy,setBusy]=useState(true),[error,setError]=useState('');
  const [tab,setLocalTab]=useState(activeTab),[revision,setRevision]=useState(0),[draft,setDraft]=useState(null),[step,setStep]=useState(3),[saving,setSaving]=useState(false),[selectedCampaign,setSelectedCampaign]=useState(null);
  useEffect(()=>{setLocalTab(activeTab);setDraft(null);},[activeTab]);
  function setTab(value){setLocalTab(value);onTabChange?.(value);}
  const updated=useCallback(()=>setRevision(r=>r+1),[]);
  useEffect(()=>{let active=true;if(revision===0)setBusy(true);setError('');
    Promise.all([fetchStudents(section.id),fetchSectionCampaigns(section.id)]).then(([s,c])=>{if(active){setStudents(s);setCampaigns(c);}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setBusy(false);});
    return()=>{active=false;};
  },[section.id,revision]);
  function prepare(type){
    setDraft({...newDraft(),branchId:branch.id,sectionId:section.id,department:branch.code,year,section:section.name,type,students:students.map(s=>({...s,attendance:s.attendance==null?'':String(s.attendance),marks:s.marks==null?'':String(s.marks)})),questions:[...questionDefaults[type]],name:`${branch.code} ${year} ${section.name} - ${type}`});setStep(4);setError('');
  }
  async function confirm(){if(saving)return;setSaving(true);setError('');try{const value=buildCampaign(draft,crypto.randomUUID(),new Date().toISOString());await saveSectionCampaign(section.id,value);setDraft(null);setTab('overview');updated();}catch(e){setError(e.message);}finally{setSaving(false);}}
  return <section className="section-workspace"><div className="college-title"><div><span className="eyebrow">{branch.code} / {year}</span><h1>Section {section.name}</h1><p>{students.length} students / {branch.name}</p></div></div><Notice error={error}/>{error&&<button className="btn-secondary" onClick={updated}>Retry section data</button>}<div className={`section-workspace-grid ${tab==='calling'&&!draft?'wide':''}`}><div className="section-main-content">{draft?<fieldset className="upload-fieldset" disabled={saving}><CampaignWizard draft={draft} setDraft={setDraft} step={step} setStep={setStep} onConfirm={confirm} minStep={4} busy={saving} onBack={()=>setDraft(null)}/></fieldset>:<><div className="section-tabs" role="tablist" aria-label="Section modules">{[{key:'overview',label:'Overview',icon:LayoutIcon},{key:'calling',label:'Calling',icon:Phone},{key:'feedback',label:'Feedback',icon:MessageSquareText},{key:'students',label:'Students',icon:Users}].map(({key,label,icon:Icon})=><button role="tab" aria-selected={tab===key} className={tab===key?'active':''} onClick={()=>setTab(key)} key={key}><Icon size={17}/>{label}</button>)}</div>{busy?<Loading text="Loading section..."/>:!error&&<>{tab==='overview'&&<><div className="module-cards"><button className="module-card violet" onClick={()=>setTab('feedback')}><span><MessageSquareText size={26}/></span><h2>Feedback</h2><p>Record concerns and track their resolution.</p><b>Open module <ArrowRight size={16}/></b></button></div><div className="college-panel"><div className="panel-heading-row"><h2>Saved communication setups</h2><span className="count-pill">{campaigns.length}</span></div>{campaigns.length?<div className="saved-setups">{campaigns.map(c=><button key={c.id} onClick={()=>setSelectedCampaign(c.details)}><FileSpreadsheet size={20}/><span><b>{c.name}</b><small>{c.student_count} students / {displayDate(c.created_at)}</small></span><Eye size={17}/></button>)}</div>:<p className="empty-copy">No communication setups saved yet.</p>}</div></>}{tab==='calling'&&<Calling section={section} onSaved={updated}/>}{tab==='feedback'&&<><div className="prepare-strip"><span>Feedback conversations with parents</span><button className="btn-secondary" onClick={()=>prepare('Feedback')}>Prepare communication <ArrowRight size={16}/></button></div><CallFeedback sectionId={section.id}/><FeedbackPanel sectionId={section.id} students={students} onSaved={updated}/></>}{tab==='students'&&<StudentsPanel section={section} students={students} onSaved={updated}/>}</>}</>}</div>{(tab!=='calling'||draft)&&<SectionHistory sectionId={section.id} revision={revision}/>}</div>{selectedCampaign&&<Dialog title="Communication setup" className="wide-dialog" onClose={()=>setSelectedCampaign(null)}><CampaignDetail campaign={selectedCampaign}/></Dialog>}</section>;
}
function LayoutIcon(props){return <FileSpreadsheet {...props}/>;}
