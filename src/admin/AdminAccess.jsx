import React,{useEffect,useRef,useState} from 'react';
import {Plus} from 'lucide-react';
import {callingRequest} from '../callingApi';
import Dialog from './Dialog';
import {Notice,Loading,CardMenu} from './Ui';

// Add and remove share this dialog. Both ask for the signed-in admin's own password.
function AccessDialog({title,adding,target,onDone,onClose}){
  const [form,setForm]=useState({email:'',password:'',existing:false,your_password:''});
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),pending=useRef(false);
  const change=e=>setForm(f=>({...f,[e.target.name]:e.target.type==='checkbox'?e.target.checked:e.target.value}));
  async function submit(e){
    e.preventDefault();if(pending.current)return;
    pending.current=true;setBusy(true);setError('');
    try{
      const result=adding
        ?await callingRequest('/admins',{method:'POST',body:form})
        :await callingRequest(`/admins/${target.id}/remove`,{method:'POST',body:{your_password:form.your_password}});
      onDone(result);onClose();
    }catch(e){setError(e.message);setBusy(false);pending.current=false;}
  }
  return <Dialog title={title} onClose={onClose} busy={busy}><form className="college-form" onSubmit={submit}>
    {adding?<>
      <label htmlFor="new-admin-email">Their email address</label><input id="new-admin-email" name="email" type="email" autoComplete="off" value={form.email} onChange={change} maxLength={254} required disabled={busy}/>
      <label htmlFor="new-admin-password">Password for them (new account, 8 or more characters)</label><input id="new-admin-password" name="password" type="password" autoComplete="new-password" value={form.password} onChange={change} minLength={8} maxLength={72} disabled={busy}/>
      <label className="check-row"><input name="existing" type="checkbox" checked={form.existing} onChange={change} disabled={busy}/> This person already has an account</label>
    </>:<p>Remove admin access for {target.email}? Their account is kept.</p>}
    <label htmlFor="your-password">Enter your login password</label><input id="your-password" name="your_password" type="password" autoComplete="current-password" value={form.your_password} onChange={change} required disabled={busy}/>
    <Notice error={error}/><div className="modal-actions"><button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button><button className={adding?'btn-primary':'btn-secondary danger'} disabled={busy}>{busy?'Saving...':adding?'Give access':'Remove access'}</button></div>
  </form></Dialog>;
}

export default function AdminAccess({user}){
  const [admins,setAdmins]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [dialog,setDialog]=useState(null),[retry,setRetry]=useState(0);
  useEffect(()=>{let active=true;setLoading(true);setError('');
    callingRequest('/admins').then(found=>{if(active)setAdmins(found);}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[retry]);
  const added=admin=>{setAdmins(list=>[...list,admin].sort((a,b)=>a.email.localeCompare(b.email)));setMessage(admin.created?`${admin.email} can now sign in with the password you set.`:`${admin.email} now has admin access, with their existing password.`);};
  const removed=({id})=>{setAdmins(list=>list.filter(a=>a.id!==id));setMessage('Admin access removed.');};
  return <section><div className="college-title"><div><span className="eyebrow">SECURITY</span><h1>Admin access</h1><p>Admins can see all student data, place calls and add other admins.</p></div><button className="btn-primary" onClick={()=>{setMessage('');setDialog({adding:true});}}><Plus size={18}/> Add admin</button></div>
    <Notice error={error} message={message}/>{error&&<button className="btn-secondary" onClick={()=>setRetry(n=>n+1)}>Retry</button>}
    {loading?<Loading text="Loading admins..."/>:admins.length>0&&<div className="college-panel no-pad"><div className="table-scroll"><table className="faculty-table"><thead><tr><th>Email</th><th>Last sign in</th><th className="actions-cell">Actions</th></tr></thead><tbody>{admins.map(a=><tr key={a.id}><td>{a.email}{a.id===user.id&&<span className="status-pill">You</span>}</td><td>{a.last_sign_in_at?new Date(a.last_sign_in_at).toLocaleDateString('en-IN',{dateStyle:'medium'}):'Never'}</td><td className="actions-cell">{a.id!==user.id&&<CardMenu label={`Options for ${a.email}`} deleteLabel={`Remove access for ${a.email}`} deleteText="Remove access" onDelete={()=>{setMessage('');setDialog({target:a});}}/>}</td></tr>)}</tbody></table></div></div>}
    {dialog&&<AccessDialog title={dialog.adding?'Add admin':'Remove admin access'} adding={dialog.adding} target={dialog.target} onDone={dialog.adding?added:removed} onClose={()=>setDialog(null)}/>}
  </section>;
}
