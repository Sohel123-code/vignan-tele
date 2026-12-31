import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../backend/app.js';
import {createAdmissions} from '../backend/admissions.js';
import {parseLeads,sampleWorkbook} from '../backend/admission/import.js';

const users={admin:{id:'1',email:'a@x.test',app_metadata:{role:'admin'}},other:{id:'2',email:'b@x.test',app_metadata:{}}};
const db={auth:{getUser:async token=>({data:{user:users[token]||null},error:null})}};
const config={origins:[],supabaseUrl:'https://example.supabase.co',supabaseKey:'sb_secret_test'};

test('admission calling is mounted with the portal admin sign-in',async t=>{
  const imported=[];
  const store={stats:async()=>({total:0}),importLeads:async(upload,leads)=>{imported.push({upload,leads});return leads.length;}};
  const admission=createAdmissions(db,config,{env:{},address:async()=>'https://tunnel.example',store});
  const server=createApp({db,config,calls:{readiness:async()=>({ready:true,missing:[]})},admission}).listen(0);
  t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}/api`;
  const get=(path,token,extra={})=>fetch(base+path,{...extra,headers:{...(token&&{Authorization:`Bearer ${token}`}),...extra.headers}});
  assert.equal((await get('/admission/health')).status,200);
  assert.equal((await get('/admission/stats')).status,401);
  assert.equal((await get('/admission/stats','other')).status,403);
  assert.equal((await get('/admission/stats','admin')).status,200);
  assert.equal((await get('/calling/config')).status,401);
  assert.equal((await get('/calling/config','admin')).status,200);
  const upload=await get('/admission/uploads?name=students.xlsx','admin',{method:'POST',headers:{'content-type':'application/octet-stream'},body:sampleWorkbook()});
  assert.equal(upload.status,200);
  assert.equal((await upload.json()).added,1);
  assert.equal(imported[0].leads[0].parent_phone,'+919000000002');
  assert.match(admission.streamPath,/^\/api\/admission\/stream\/[0-9a-f]{32}$/);
});

test('a student list without phone numbers is refused',()=>{
  assert.throws(()=>parseLeads(Buffer.from('Student Name\nA')),/columns/);
});
