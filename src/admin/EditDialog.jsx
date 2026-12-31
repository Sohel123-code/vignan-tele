import React,{useRef,useState} from 'react';
import Dialog from './Dialog';
import {Notice} from './Ui';

// One small form for changing a saved record. fields: [{name,label,options,required}]
export default function EditDialog({title,fields,initial,onSave,onClose}){
  const [values,setValues]=useState(()=>Object.fromEntries(fields.map(f=>[f.name,initial[f.name]??''])));
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),pending=useRef(false);
  const change=e=>setValues(current=>({...current,[e.target.name]:e.target.value}));
  async function submit(e){
    e.preventDefault();if(pending.current)return;
    pending.current=true;setBusy(true);setError('');
    try{await onSave(values);onClose();}
    catch(e){setError(e.message);setBusy(false);pending.current=false;}
  }
  return <Dialog title={title} onClose={onClose} busy={busy}><form className="college-form" onSubmit={submit}>
    {fields.map(f=><React.Fragment key={f.name}><label htmlFor={`edit-${f.name}`}>{f.label}</label>{f.options
      ?<select id={`edit-${f.name}`} name={f.name} value={values[f.name]} onChange={change} disabled={busy}>{f.options.map(o=><option key={o}>{o}</option>)}</select>
      :<input id={`edit-${f.name}`} name={f.name} value={values[f.name]} onChange={change} required={f.required!==false} maxLength={150} disabled={busy}/>}</React.Fragment>)}
    <Notice error={error}/><div className="modal-actions"><button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>{busy?'Saving...':'Save changes'}</button></div>
  </form></Dialog>;
}
