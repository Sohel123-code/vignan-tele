import React, {useEffect,useRef,useState} from 'react';
import {Plus,ArrowLeft,ArrowRight,Building2,GraduationCap,Search,LogOut,ArrowUpRight,RefreshCw,ShieldCheck} from 'lucide-react';
import {Logo} from '../Brand';
import {fetchBranches,addBranch,fetchSections,addSection,updateBranch,deleteBranch,updateSection,deleteSection} from '../supabaseData';
import {academicYears} from '../college';
import Dialog from './Dialog';
import EditDialog from './EditDialog';
import Admissions from './Admissions';
import AdminAccess from './AdminAccess';
import {useDeleteConfirm} from './ConfirmDelete';
import SectionWorkspace from './SectionWorkspace';
import Dashboard from './Dashboard';
import Faculty from './Faculty';
import {Notice,Loading,Empty,CardMenu} from './Ui';

function AddDialog({branch,year,onClose,onAdded}) {
  const isSection=Boolean(branch);
  const [name,setName]=useState(''),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const pending=useRef(false);
  async function submit(e){
    e.preventDefault();if(pending.current)return;
    pending.current=true;setBusy(true);setError('');
    try{const entry=isSection?await addSection(branch.id,year,name):await addBranch(name,code);onAdded(entry);onClose();}
    catch(e){setError(e.message);setBusy(false);pending.current=false;}
  }
  return <Dialog title={isSection?'Add section':'Add branch'} onClose={onClose} busy={busy}>
    {isSection&&<p className="dialog-context">{branch.name} / {year}</p>}
    <form onSubmit={submit} className="college-form">
      <label htmlFor="entry-name">{isSection?'Section name':'Branch name'}</label>
      <input id="entry-name" value={name} onChange={e=>setName(e.target.value)} placeholder={isSection?'e.g. A':'e.g. Computer Science and Engineering'} required maxLength={isSection?10:100} disabled={busy}/>
      {!isSection&&<><label htmlFor="entry-code">Branch code</label><input id="entry-code" value={code} onChange={e=>setCode(e.target.value.toUpperCase())} placeholder="e.g. CSE" required maxLength={20} disabled={busy}/></>}
      <Notice error={error}/><div className="modal-actions"><button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy||!name.trim()||(!isSection&&!code.trim())}>{busy?'Saving...':isSection?'Add section':'Add branch'}</button></div>
    </form>
  </Dialog>;
}
export default function Workspace({user,onSignOut}) {
  const [view,setView]=useState(()=>window.location.pathname==='/admin/admissions'?'admissions':'dashboard'),[activeTab,setActiveTab]=useState('overview');
  const [branches,setBranches]=useState([]),[sections,setSections]=useState([]);
  const [branch,setBranch]=useState(null),[year,setYear]=useState(''),[section,setSection]=useState(null);
  const [loading,setLoading]=useState(true),[sectionLoading,setSectionLoading]=useState(false);
  const [error,setError]=useState(''),[sectionError,setSectionError]=useState('');
  const [modal,setModal]=useState(null),[query,setQuery]=useState(''),[retry,setRetry]=useState(0);
  const [signingOut,setSigningOut]=useState(false);
  const [editing,setEditing]=useState(null);
  const [confirmDelete,deleteDialog]=useDeleteConfirm();
  const byName=(a,b)=>a.name.localeCompare(b.name);
  async function saveEdit(values){
    if(editing.kind==='branch'){const entry=await updateBranch(editing.entry.id,values.name,values.code);setBranches(prev=>prev.map(b=>b.id===entry.id?entry:b).sort(byName));}
    else{const entry=await updateSection(editing.entry.id,values.name);setSections(prev=>prev.map(s=>s.id===entry.id?entry:s).sort(byName));}
  }
  async function removeEntry(kind,entry){
    if(!await confirmDelete(`Delete ${kind} ${kind==='branch'?entry.code:entry.name}? This cannot be undone.`))return;
    const report=kind==='branch'?setError:setSectionError;report('');
    try{await (kind==='branch'?deleteBranch:deleteSection)(entry.id);(kind==='branch'?setBranches:setSections)(prev=>prev.filter(item=>item.id!==entry.id));}
    catch(e){report(e.message);}
  }
  const actions=(kind,entry,label)=><CardMenu label={`Options for ${kind} ${label}`} editLabel={`Edit ${kind} ${label}`} deleteLabel={`Delete ${kind} ${label}`} onEdit={()=>setEditing({kind,entry})} onDelete={()=>removeEntry(kind,entry)}/>;
  useEffect(()=>{
    let active=true;setLoading(true);setError('');
    fetchBranches().then(data=>{if(active)setBranches(data);}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[retry]);
  useEffect(()=>{
    let active=true;setSections([]);setSectionError('');
    if(!branch||!year){setSectionLoading(false);return;}
    setSectionLoading(true);
    fetchSections(branch.id,year).then(data=>{if(active)setSections(data);}).catch(e=>{if(active)setSectionError(e.message);}).finally(()=>{if(active)setSectionLoading(false);});
    return()=>{active=false;};
  },[branch,year,retry]);
  function selectBranch(value){setView('branches');setBranch(value);setYear('');setSection(null);setActiveTab('overview');}
  function home(){setView('dashboard');setBranch(null);setYear('');setSection(null);}
  function showBranches(){setView('branches');setBranch(null);setYear('');setSection(null);}
  function showFaculty(){setView('faculty');}
  function showAdmins(){setView('admins');}
  function showAdmissions(){setView('admissions');window.scrollTo?.(0,0);}
  function openSection(value){setSection(value);setActiveTab('overview');setView('branches');}
  async function logout(){setSigningOut(true);try{await onSignOut();}catch{setError('Unable to sign out. Please retry.');setSigningOut(false);}}
  // One level up from the current page; the dashboard is the top.
  const back=view==='dashboard'?null:view==='branches'&&section?{label:'Back to sections',go:()=>setSection(null)}:view==='branches'&&branch?{label:'Back to branches',go:showBranches}:{label:'Back to dashboard',go:home};
  const filtered=branches.filter(b=>`${b.name} ${b.code}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="portal college-portal">
    <header className="college-topbar"><Logo/><div className="college-topbar-right"><a className="topbar-action" href="/" aria-label="College homepage"><ArrowUpRight size={18}/><span>Homepage</span></a><button className="topbar-action" aria-label="Admin access" onClick={showAdmins}><ShieldCheck size={18}/><span>Admin access</span></button><button className="topbar-action" aria-label="Sign out" onClick={logout} disabled={signingOut}><LogOut size={18}/><span>{signingOut?'Signing out...':'Sign out'}</span></button><div className="college-admin"><span>{(user.email||'A')[0].toUpperCase()}</span><div><b>Administrator</b><small>{user.email}</small></div></div></div></header>
    <main className="college-main">
      {back&&<button className="btn-secondary page-back" onClick={back.go}><ArrowLeft size={17}/> {back.label}</button>}
      <nav className="college-breadcrumb" aria-label="Breadcrumb"><button onClick={home}>Dashboard</button>{view==='faculty'&&<><span>/</span><span>Faculty</span></>}{view==='admissions'&&<><span>/</span><span>Admissions</span></>}{view==='admins'&&<><span>/</span><span>Admin access</span></>}{view==='branches'&&<><span>/</span><button onClick={showBranches}>Branches</button></>}{view==='branches'&&branch&&<><span>/</span><button onClick={()=>{setYear('');setSection(null);}}>{branch.code}</button></>}{view==='branches'&&year&&<><span>/</span><button onClick={()=>setSection(null)}>{year}</button></>}{view==='branches'&&section&&<><span>/</span><span>Section {section.name}</span></>}</nav>
      {view==='dashboard'?<><Dashboard onBranches={showBranches} onFaculty={showFaculty} onBranch={selectBranch}/><section className="college-panel admissions-entry"><div><h2>Admissions</h2><p>Upload prospective students and place admission calls.</p></div><button className="btn-primary" onClick={showAdmissions}>Open admissions <ArrowRight size={16}/></button></section></>:view==='admins'?<AdminAccess user={user}/>:view==='admissions'?<Admissions/>:view==='faculty'?<Faculty branches={branches} onBranches={showBranches}/>:!branch?<><div className="college-title"><div><span className="eyebrow">ACADEMIC ADMINISTRATION</span><h1>Branches</h1><p>Select a branch to manage students and parent communication.</p></div><button className="btn-primary" onClick={()=>setModal('branch')}><Plus size={18}/> Add branch</button></div>
        <div className="college-overview"><div><Building2 size={22}/><span><b>{loading?'--':branches.length}</b><small>Branches</small></span></div><div><GraduationCap size={23}/><span><b>4</b><small>Academic years</small></span></div><div className="college-overview-note"><span className={`connection-indicator ${error?'offline':''}`}/><span>{loading?'Connecting...':error?'Connection needs attention':'Connected to Supabase'}</span></div></div>
        <div className="college-section-heading"><h2>Branches</h2><label className="college-search"><Search size={18}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search branches" aria-label="Search branches"/></label></div>
        <Notice error={error}/>{error&&<button className="btn-secondary" onClick={()=>setRetry(r=>r+1)}><RefreshCw size={16}/> Retry connection</button>}
        {loading?<Loading text="Loading branches..."/>:(filtered.length?<div className="branch-grid">{filtered.map(b=><div className="record-card branch-record" key={b.id}><button className="branch-card" onClick={()=>selectBranch(b)}><span className="branch-card-icon"><Building2 size={24}/></span><h3>{b.code}</h3><p>{b.name}</p><span className="branch-card-link">View years & sections <ArrowRight size={17}/></span></button>{actions('branch',b,b.code)}</div>)}</div>:!error&&<Empty title={query?'No matching branches':'Add your first branch'}>{!query&&<p>Use Add branch to create a department.</p>}</Empty>)}</>:
      section?<SectionWorkspace key={section.id} section={section} branch={branch} year={year} activeTab={activeTab} onTabChange={setActiveTab}/>:
      <><div className="college-title"><div><span className="eyebrow">{branch.code}</span><h1>{branch.name}</h1><p>Choose an academic year and section.</p></div></div><div className="year-panel"><h2>Academic year</h2><div className="year-chips">{academicYears.map(y=><button key={y} className={`year-chip ${year===y?'active':''}`} aria-pressed={year===y} onClick={()=>{setYear(y);setSection(null);}}><GraduationCap size={18}/>{y}</button>)}</div></div>
        {year&&<section className="sections-area"><div className="college-section-heading"><div><h2>Sections</h2><p>{branch.code} / {year}</p></div><button className="btn-primary" onClick={()=>setModal('section')}><Plus size={17}/> Add section</button></div><Notice error={sectionError}/>{sectionError&&<button className="btn-secondary" onClick={()=>setRetry(r=>r+1)}>Retry</button>}{sectionLoading?<Loading text="Loading sections..."/>:(sections.length?<div className="section-grid">{sections.map(s=><div className="record-card section-record" key={s.id}><button className="section-card-btn" aria-label={`Open section ${s.name}`} onClick={()=>openSection(s)}><span className="section-monogram">{s.name}</span><span><b>Section {s.name}</b><small>{branch.code} / {year}</small></span></button>{actions('section',s,s.name)}</div>)}</div>:!sectionError&&<Empty title="No sections yet"><p>Add a section for {year}.</p></Empty>)}</section>}</>}
    </main><footer className="college-footer"><span>VIIT | Academic Administration</span><span>Parent communication & student support</span></footer>
    {deleteDialog}
    {editing&&<EditDialog title={`Edit ${editing.kind}`} fields={editing.kind==='branch'?[{name:'name',label:'Branch name'},{name:'code',label:'Branch code'}]:[{name:'name',label:'Section name'}]} initial={editing.entry} onSave={saveEdit} onClose={()=>setEditing(null)}/>}
    {modal&&<AddDialog branch={modal==='section'?branch:null} year={year} onClose={()=>setModal(null)} onAdded={entry=>modal==='section'?setSections(prev=>[...prev,entry].sort((a,b)=>a.name.localeCompare(b.name))):setBranches(prev=>[...prev,entry].sort((a,b)=>a.name.localeCompare(b.name)))}/>}
  </div>;
}

