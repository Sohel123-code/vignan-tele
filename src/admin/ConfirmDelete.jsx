import React,{useRef,useState} from 'react';
import Dialog from './Dialog';
import {Notice} from './Ui';
import {verifyPassword} from '../auth';

function PasswordDialog({message,onDone}){
  const [password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),pending=useRef(false);
  async function submit(e){
    e.preventDefault();if(pending.current||!password)return;
    pending.current=true;setBusy(true);setError('');
    try{await verifyPassword(password);onDone(true);}
    catch(e){setError(e.message);setPassword('');setBusy(false);pending.current=false;}
  }
  return <Dialog title="Confirm delete" onClose={()=>onDone(false)} busy={busy}><form className="college-form" onSubmit={submit}>
    <p>{message}</p>
    <label htmlFor="delete-password">Enter your login password</label>
    <input id="delete-password" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required disabled={busy}/>
    <Notice error={error}/><div className="modal-actions"><button type="button" className="btn-secondary" disabled={busy} onClick={()=>onDone(false)}>Cancel</button><button className="btn-secondary danger" disabled={busy||!password}>{busy?'Checking...':'Delete'}</button></div>
  </form></Dialog>;
}

// const [confirmDelete,dialog]=useDeleteConfirm(); render {dialog}, then
// `if(!await confirmDelete(message))return;` is true only after the right password.
export function useDeleteConfirm(){
  const [request,setRequest]=useState(null);
  const confirmDelete=message=>new Promise(resolve=>setRequest({message,resolve}));
  const done=ok=>{request.resolve(ok);setRequest(null);};
  return [confirmDelete,request&&<PasswordDialog message={request.message} onDone={done}/>];
}
