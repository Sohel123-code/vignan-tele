import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Building2,MoreVertical,Pencil,RefreshCw,Trash2} from 'lucide-react';

export function Notice({error,message}) {
  return error||message?<div className={`college-notice ${error?'error':'success'}`} role={error?'alert':'status'}>{error||message}</div>:null;
}
// Three dots for a record. Edit and Delete show only after clicking them.
export function CardMenu({label,editLabel,deleteLabel,deleteText='Delete',onEdit,onDelete,disabled}) {
  // The list is drawn on the page itself, so a scrolling table cannot cut it off.
  const [place,setPlace]=useState(null),toggle=useRef(null),list=useRef(null);
  function show(){
    const box=toggle.current.getBoundingClientRect(),right=Math.max(8,window.innerWidth-box.right);
    setPlace(window.innerHeight-box.bottom<110?{right,bottom:window.innerHeight-box.top+4}:{right,top:box.bottom+4});
  }
  function hide(focus){setPlace(null);if(focus)toggle.current.focus();}
  useEffect(()=>{
    if(!place)return;
    list.current.querySelector('button').focus();
    const outside=e=>{if(!list.current.contains(e.target)&&!toggle.current.contains(e.target))hide();};
    const keys=e=>{if(e.key==='Escape'||e.key==='Tab'){e.preventDefault();hide(true);}};
    const moved=()=>hide();
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',keys);
    window.addEventListener('scroll',moved,true);window.addEventListener('resize',moved);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',keys);window.removeEventListener('scroll',moved,true);window.removeEventListener('resize',moved);};
  },[place]);
  const pick=action=>()=>{hide(true);action();};
  return <div className="card-menu">
    <button type="button" ref={toggle} className="icon-action" aria-label={label} title="Options" aria-expanded={!!place} disabled={disabled} onClick={()=>place?hide():show()}><MoreVertical size={18}/></button>
    {place&&createPortal(<div className="card-menu-list" ref={list} style={place}>{onEdit&&<button type="button" aria-label={editLabel} onClick={pick(onEdit)}><Pencil size={15}/> Edit</button>}<button type="button" className="danger" aria-label={deleteLabel} onClick={pick(onDelete)}><Trash2 size={15}/> {deleteText}</button></div>,toggle.current.closest('.portal')||document.body)}
  </div>;
}
export function Loading({text='Loading...'}) {return <div className="college-loading" role="status"><RefreshCw size={19} className="spin"/>{text}</div>;}
export function Empty({title,children}) {return <div className="college-empty"><Building2 size={28}/><h3>{title}</h3>{children}</div>;}
