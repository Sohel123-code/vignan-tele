import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as XLSX from 'xlsx';
import {PGlite} from '@electric-sql/pglite';
import {normalizePhone} from '../backend/lib/phone.js';
import {parseCallList,sampleWorkbook,uploadName} from '../backend/lib/upload.js';
import {saveStudents} from '../backend/lib/students.js';
import {createApp} from '../backend/app.js';
import {readConfig} from '../backend/lib/config.js';

function workbook(rows,type='xlsx'){const b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet(rows),'Contacts');return XLSX.write(b,{type:'buffer',bookType:type});}
test('the prescribed XLS/XLSX call list keeps every row and takes the parent number, not the student number',()=>{
 for(const phone of ['9876543210','919876543210','09876543210','+91 98765-43210'])assert.equal(normalizePhone(phone),'+919876543210');
 for(const phone of ['abc9876543210','++919876543210','123',null,''])assert.equal(normalizePhone(phone),null);
 const headings=['Student ID','Student Name','Parent Name','Student Phone','Phone','Parent / Guardian Phone','Branch'];
 for(const type of ['xlsx','xls']){
  const rows=parseCallList(workbook([headings,['S1','Asha','Ravi','9111111111','9222222222',9876543210,'CSE'],[],['S2','Kiran','','','','bad','']],type));
  assert.equal(rows.length,2);assert.equal(rows[0].phone,'+919876543210');assert.equal(rows[0].parent_name,'Ravi');assert.equal(rows[0].details.branch,'CSE');assert.equal(rows[0].details.student_phone,'9111111111');assert.equal(rows[0].reason,null);
  assert.equal(rows[1].row,4);assert.equal(rows[1].phone,null);assert.match(rows[1].reason,/parent_name is empty; Invalid parent phone/);
 }
 assert.equal(parseCallList(workbook([['student_id','student_name','guardian_name','guardian_mobile_number'],['S1','A','G','9876543210']]))[0].phone,'+919876543210');
 assert.throws(()=>parseCallList(sampleWorkbook()),/No usable rows/,'The untouched template cannot be imported');
 assert.throws(()=>parseCallList(workbook([['name','phone'],['A','9876543210']])),/student_id, student_name/);
 assert.throws(()=>parseCallList(workbook([['student_id','student_name','parent_name','student_phone'],['S1','A','P','9876543210']])),/parent_phone/);
 assert.throws(()=>parseCallList(workbook([['student_id','student_name','parent_name','parent_phone'],...Array.from({length:201},()=>['S','A','P','9876543210'])])),/200 rows/);
 assert.equal(uploadName(Buffer.from('తరగతి.xlsx').toString('latin1')),'తరగతి.xlsx');
});
test('uploaded students are added once, with invalid optional values made safe',async()=>{
 let inserted;
 const db={from(table){assert.equal(table,'students');return {select(){return this;},eq(){return this;},async limit(){return {data:[{student_id:'OLD1'}]};},async insert(rows){inserted=rows;return {};}};}};
 const row=(student_id,details={},reason=null)=>({student_id,student_name:'A',parent_name:'P',phone:'+919876543210',details,reason});
 assert.equal(await saveStudents(db,'s1',[row('old1'),row('N1',{attendance:'92%',marks:'400',language:'Hindi',feedback_topic:'bus'}),row('n1'),row('BAD',{},'Invalid parent phone number')]),1);
 assert.deepEqual(inserted,[{section_id:'s1',student_id:'N1',student_name:'A',parent_name:'P',phone:'+919876543210',attendance:92,marks:null,language:'English',feedback_topic:'Bus'}]);
});
test('API requires a trusted admin role and allows only configured origins',async()=>{
 const db={auth:{getUser:async token=>({data:{user:{id:'u',app_metadata:{role:token==='admin'?'admin':'student'},user_metadata:{role:'admin'}}}})}};
 const server=createApp({db,config:readConfig({})}).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const url=`http://127.0.0.1:${server.address().port}/api/calling/sample`;
 const get=(token,origin='http://localhost:5173')=>fetch(url,{headers:{Origin:origin,...(token?{Authorization:`Bearer ${token}`}:{})}});
 try{
  assert.equal((await get()).status,401);assert.equal((await get('student')).status,403);
  const ok=await get('admin');assert.equal(ok.status,200);assert.equal(ok.headers.get('access-control-allow-origin'),'http://localhost:5173');
  assert.equal((await get('admin','https://untrusted.example')).headers.get('access-control-allow-origin'),null);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('calling SQL is rerunnable: atomic uploads, queue, pause, webhook idempotency, retries, opt-outs and RLS',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);
   create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
   create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
   grant usage on schema public,auth to authenticated,anon,service_role;`);
  await db.exec(readFileSync('supabase/schema.sql','utf8'));
  const migration=readFileSync('supabase/calling.sql','utf8');await db.exec(migration);await db.exec(migration);
  const actor='11111111-1111-4111-8111-111111111111';await db.query('insert into auth.users values($1)',[actor]);
  const branch=(await db.query("insert into branches(name,code) values('Computer Science','CSE') returning id")).rows[0].id;
  const section=(await db.query("insert into sections(branch_id,year,name) values($1,'1st Year','A') returning id",[branch])).rows[0].id;
  await db.exec('set role service_role');
  const mutate=async(action,id,data={})=>(await db.query('select calling_mutate($1,$2,$3::jsonb) result',[action,id,JSON.stringify(data)])).rows[0].result;
  const claim=async()=>(await db.query('select calling_claim(1000) result')).rows[0].result;
  const phone='+919876543210';const phone2='+919876543211';
  const c=await mutate('create',null,{section_id:section,name:'Feedback demo',language:'te',actor});
  await mutate('questions',c.id,{questions:[{question_text:'How was college?',answer_type:'text'}]});
  const contacts=[{name:'One',phone,extra:{}},{name:'Two',phone:phone2,extra:{}}];
  assert.deepEqual(await mutate('upload',c.id,{contacts,max_contacts:5}),{inserted:2,duplicates:0});
  assert.deepEqual(await mutate('upload',c.id,{contacts,max_contacts:5}),{inserted:0,duplicates:2});
  await assert.rejects(mutate('upload',c.id,{contacts:[{phone:'+919876543212'},{phone:'+919876543213'},{phone:'+919876543214'},{phone:'+919876543215'}],max_contacts:5}),/limit/);
  await assert.rejects(mutate('start',c.id,{revision:1,actor,allowed_phones:[phone,phone2]}),/Script changed/);
  await assert.rejects(mutate('start',c.id,{revision:2,actor,allowed_phones:[phone]}),/DEMO_ALLOWED/);
  await mutate('start',c.id,{revision:2,actor,allowed_phones:[phone,phone2]});
  const job=await claim();assert.ok(job.attempt.id);assert.equal(await claim(),null,'Pacing is persistent');
  await mutate('pause',c.id);await db.query("update calling_campaigns set next_dispatch_at=now()-interval '1 minute' where id=$1",[c.id]);assert.equal(await claim(),null,'Pause prevents new claims');
  await assert.rejects(mutate('questions',c.id,{questions:[{question_text:'changed',answer_type:'text'}]}),/new campaign/);
  const provider='provider-1';await db.query("select calling_delivery($1,$2,'calling',null)",[job.attempt.id,provider]);
  const match=(await db.query('select calling_match($1,$2,null) result',[provider,job.contact.phone])).rows[0].result;assert.equal(match.attempt.id,job.attempt.id);
  const finish=async(eventId,status)=>{
   const event=(await db.query("insert into calling_webhook_events(event_id,payload) values($1,'{}') returning id",[eventId])).rows[0].id;
   await db.query('select calling_finish($1,$2,$3::jsonb)',[event,job.attempt.id,JSON.stringify({status,outcome:status,outperoCallId:provider,summary:'Feedback received',durationSeconds:45,items:[],source:'not_requested'})]);return event;
  };
  const event=await finish('event-1','no_answer');await db.query('select calling_finish($1,$2,$3::jsonb)',[event,job.attempt.id,JSON.stringify({status:'completed'})]);await finish('event-2','completed');
  assert.equal((await db.query('select * from calling_feedback')).rows.length,1);
  assert.equal((await db.query('select call_status from calling_contacts where id=$1',[job.contact.id])).rows[0].call_status,'no_answer');
  assert.equal((await mutate('retry',c.id)).requeued,1);
  await mutate('start',c.id,{revision:2,actor,allowed_phones:[phone,phone2]});
  await db.query("update calling_contacts set created_at=now()-interval '1 hour' where id=$1",[job.contact.id]);
  const retry=await claim();assert.equal(retry.contact.id,job.contact.id);
  assert.equal((await db.query('select calling_match(null,$1,null) result',[job.contact.phone])).rows[0].result,null,'Phone alone cannot match a retried attempt');
  await db.query("select calling_delivery($1,'provider-2','calling',null)",[retry.attempt.id]);
  const optout=(await db.query("insert into calling_webhook_events(event_id,payload) values('optout','{}') returning id")).rows[0].id;
  await db.query('select calling_finish($1,$2,$3::jsonb)',[optout,retry.attempt.id,JSON.stringify({status:'do_not_call',outcome:'do_not_call',outperoCallId:'provider-2',items:[]})]);
  assert.equal((await db.query('select phone from calling_suppressions')).rows[0].phone,job.contact.phone);
  await db.query("select calling_delivery($1,'provider-2','calling',null)",[retry.attempt.id]);
  assert.equal((await db.query('select call_status from calling_contacts where id=$1',[job.contact.id])).rows[0].call_status,'do_not_call','Late intake acknowledgement cannot regress terminal result');
  await db.exec(`reset role;set role authenticated;set request.jwt.claims='{"app_metadata":{"role":"student"},"user_metadata":{"role":"admin"}}';`);
  assert.equal((await db.query('select * from calling_contacts')).rows.length,0);
  await assert.rejects(db.query("select calling_mutate('pause',$1,'{}')",[c.id]),e=>e.code==='42501');
  await db.exec(`set request.jwt.claims='{"app_metadata":{"role":"admin"}}';`);
  assert.equal((await db.query('select * from calling_contacts')).rows.length,2);
  await assert.rejects(db.query("update calling_contacts set call_status='pending'"),e=>e.code==='42501');
  await assert.rejects(db.query('select * from calling_webhook_events'),e=>e.code==='42501');
  await db.exec('reset role');
  await db.exec('set role service_role');
  const importList=async(campaign,rows,max=2)=>(await db.query('select calling_import($1,$2::jsonb) result',[campaign,JSON.stringify({actor,file_name:'parents.xlsx',max_contacts:max,campaign:{section_id:section,name:'Imported list',language:'te'},questions:[{question_text:'How was college?',answer_type:'text'}],rows})])).rows[0].result;
  const line=(row,number,reason=null)=>({row,student_id:'S'+row,student_name:'Student '+row,parent_name:'Parent '+row,phone:reason?null:number,phone_as_entered:number,details:{attendance:'90'},reason});
  const imported=await importList(null,[line(2,'+919800000001'),line(3,'+919800000001'),line(4,'+919800000002'),line(5,'+919800000003'),line(6,'bad','Invalid parent phone number')]);
  assert.deepEqual([imported.inserted,imported.duplicates,imported.over_limit],[2,1,1]);
  const stored=(await db.query('select * from calling_upload_rows where upload_id=$1 order by row_number',[imported.upload_id])).rows;
  assert.deepEqual(stored.map(r=>r.status),['accepted','duplicate','accepted','over_limit','rejected']);
  assert.equal(stored[0].contact_id,stored[1].contact_id,'Siblings share one call');assert.equal(stored[3].parent_phone,'+919800000003');assert.equal(stored[4].phone_as_entered,'bad');
  const again=await importList(imported.campaign_id,[line(2,'+919800000001')]);assert.equal(again.inserted,0);assert.equal(again.duplicates,1);
  const count=async()=>(await db.query('select count(*)::int n from calling_campaigns')).rows[0].n;
  const before=await count();
  await assert.rejects(importList(null,[{...line(2,'+919800000009'),row:'x'}]));assert.equal(await count(),before,'A failed import leaves no partial campaign');
  await assert.rejects(importList(c.id,[line(2,'+919800000009')]),/new campaign/);
  await db.exec(`reset role;set role authenticated;set request.jwt.claims='{"app_metadata":{"role":"student"}}';`);
  assert.equal((await db.query('select * from calling_upload_rows')).rows.length,0);
  await assert.rejects(db.query("select calling_import(null,'{}')"),e=>e.code==='42501');
  await db.exec('reset role');
  const seed=readFileSync('supabase/seed-parent-feedback.sql','utf8').replace("section_text text := '<SECTION_ID>'",`section_text text := '${section}'`);
  await db.exec(seed);
  await db.query("update calling_questions set question_text='Admin edited this question' where campaign_id in(select id from calling_campaigns where name='Parent Feedback') and position=1");
  await db.exec(seed);
  const seeded=(await db.query("select id,language from calling_campaigns where name='Parent Feedback'")).rows;
  assert.equal(seeded.length,1);assert.equal(seeded[0].language,'te');
  const seededQuestions=(await db.query('select * from calling_questions where campaign_id=$1 order by position',[seeded[0].id])).rows;
  assert.equal(seededQuestions.length,10);assert.equal(seededQuestions[0].question_text,'Admin edited this question','Rerunning the seed preserves admin edits');
 }finally{await db.close();}
});
