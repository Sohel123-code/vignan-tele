import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../backend/app.js';
import {readConfig} from '../backend/lib/config.js';

// Just enough of the Supabase query builder for the calling routes.
function memoryDb(tables){
 let next=0;
 const uid=()=>`00000000-0000-4000-8000-${String(++next).padStart(12,'0')}`;
 return {auth:{getUser:async()=>({data:{user:{id:'admin',app_metadata:{role:'admin'}}}})},from(table){
  const filters=[];let op='select',value,one=false,range;
  const read=(row,key)=>key==='calling_campaigns.section_id'?tables.calling_campaigns.find(c=>c.id===row.campaign_id)?.section_id:row[key];
  let sort=false;
  const chain={select:()=>chain,limit:()=>chain,range(a,b){range=[a,b];return chain;},
   order(k){if(k==='position')sort=true;return chain;},eq(k,v){filters.push(r=>read(r,k)===v);return chain;},neq(k,v){filters.push(r=>read(r,k)!==v);return chain;},
   insert(v){op='insert';value=v;return chain;},update(v){op='update';value=v;return chain;},delete(){op='delete';return chain;},
   upsert(v,{onConflict,ignoreDuplicates}){const keys=onConflict.split(',');if(ignoreDuplicates){op='seed';value=v;return chain;}op='upsert';value=v;filters.push(r=>keys.every(k=>r[k]===v[k]));return chain;},
   single(){one=true;return chain;},maybeSingle(){one=true;return chain;},
   then(resolve){
    const rows=tables[table]??=[];let found=rows.filter(r=>filters.every(f=>f(r)));
    if(op==='seed'){for(const v of value)if(!rows.some(r=>r.campaign_id===v.campaign_id&&r.position===v.position))rows.push({id:uid(),...v});return resolve({data:null});}
    if(op==='insert'||(op==='upsert'&&!found.length)){const row={id:uid(),call_status:'pending',...value};rows.push(row);found=[row];}
    else if(op==='update'||op==='upsert')found.forEach(r=>Object.assign(r,value));
    else if(op==='delete')tables[table]=rows.filter(r=>!found.includes(r));
    if(sort)found=[...found].sort((a,b)=>a.position-b.position);
    if(range)found=found.slice(range[0],range[1]+1);
    resolve({data:one?found[0]||null:found});
   }};
  return chain;
 }};
}

test('students and questions stay inside their own section, and a call uses that section only',async()=>{
 const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',S1='11111111-1111-4111-8111-111111111111';
 const student=(id,section_id,student_name,phone)=>({id,section_id,student_id:'R1',student_name,parent_name:'Parent',phone,attendance:80,marks:null});
 const tables={calling_campaigns:[],calling_contacts:[],calling_questions:[],students:[student(S1,A,'Asha','9876543210'),student('s2',A,'Anil','+919876543210'),student('s3',B,'Bala','9876543210')]};
 const placed=[];let refused;
 const app=createApp({db:memoryDb(tables),config:readConfig({}),calls:{readiness:async()=>({ready:true,missing:[]}),start:async(...args)=>{placed.push(args);if(args[0]===refused)throw Object.assign(new Error('Busy.'),{status:409});return {status:'calling'};}}});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const api=async(path,method='GET',body)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api/calling${path}`,{method,headers:{Authorization:'Bearer x','Content-Type':'application/json'},body:body&&JSON.stringify(body)});return [r.status,await r.json()];};
 try{
  assert.deepEqual((await api(`/students?section_id=${A}`))[1].map(s=>s.student_name),['Asha','Anil']);
  const [status,question]=await api('/questions','POST',{section_id:A,question_text:'  Is the\nWi-Fi good? '});
  assert.equal(status,201);assert.equal(question.question_text,'Is the Wi-Fi good?');
  assert.equal((await api('/questions','POST',{section_id:A,question_text:'   '}))[0],400);
  // The standard questions are saved once, ahead of added ones, and can be changed.
  const list=async id=>(await api(`/questions?section_id=${id}`))[1];
  const [first,again]=await Promise.all([list(B),list(B)]);
  assert.equal(first.length,8);assert.deepEqual(again.map(q=>q.id),first.map(q=>q.id));
  assert.equal(tables.calling_campaigns.filter(c=>c.section_id===B).length,1);
  await api(`/questions/${first[4].id}`,'PUT',{section_id:B,question_text:'How is the hostel food?'});
  await api(`/questions/${first[0].id}?section_id=${B}`,'DELETE');
  assert.deepEqual((await list(B)).map(q=>q.question_text).slice(2,5),['Are you satisfied with the labs and library?','How is the hostel food?','How is the college bus transport?']);
  assert.equal((await list(B)).length,7,'A deleted question stays deleted');
  await api('/questions','POST',{section_id:B,question_text:'Another section'});
  assert.equal((await api(`/questions/${question.id}`,'PUT',{section_id:B,question_text:'Changed'}))[0],404,'Another section cannot change it');
  assert.equal((await api(`/questions/${question.id}?section_id=${B}`,'DELETE'))[0],404);
  assert.equal((await api(`/questions/${question.id}`,'PUT',{section_id:A,question_text:'Is the Wi-Fi fast?'}))[1].question_text,'Is the Wi-Fi fast?');
  assert.equal((await api('/call','POST',{student_id:S1,language:'Telugu'}))[0],202);
  await api('/call','POST',{student_id:S1});
  assert.equal(tables.calling_contacts.length,1,'Calling again reuses the same contact');
  const [contactId,language,records]=placed[0];
  assert.deepEqual([contactId,language,records.map(r=>r.name)],[tables.calling_contacts[0].id,'Telugu',['Asha','Anil']]);
  tables.calling_contacts[0].call_status='completed';
  assert.deepEqual((await api(`/students?section_id=${A}`))[1].map(s=>s.call_status),['completed','completed']);
  assert.equal((await api(`/students?section_id=${B}`))[1][0].call_status,null);
  // Call all: one call per number in this section only, at once, skipping finished ones.
  tables.students.push(student('s4',A,'Chitra','9123456780'),student('s5',A,'Deepa','9123456781'));
  placed.length=0;
  let [code,result]=await api('/call-all','POST',{section_id:A});
  assert.deepEqual([code,result.total,result.started],[202,2,2]);
  assert.deepEqual(placed.map(p=>p[2].map(r=>r.name)),[['Chitra'],['Deepa']]);
  refused=placed[1][0];placed.length=0;
  [code,result]=await api('/call-all','POST',{section_id:A,skip_completed:false});
  assert.deepEqual([result.total,result.started,result.failed.map(f=>f.error)],[3,2,['Busy.']]);
  assert.equal(tables.calling_campaigns.filter(c=>c.section_id===A).length,1);
  assert.equal((await api(`/questions/${question.id}?section_id=${A}`,'DELETE'))[0],200);
  assert.equal((await list(A)).length,8);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
