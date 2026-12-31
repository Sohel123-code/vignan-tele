// On Vercel the request that places a call and the call audio can reach different instances.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {createCallService} from '../backend/lib/calls.js';
import {createService} from '../backend/admission/service.js';
import {createApp} from '../backend/app.js';

function sharedDb(){
  const tables={calling_contacts:[{id:'p1',name:'Ravi',phone:'+919876543210',calling_campaigns:{section_id:null},calling_upload_rows:[{student_id:'S1',student_name:'Asha',details:{}}]}],calling_calls:[],calling_webhook_events:[],calling_suppressions:[]};
  const get=(row,column)=>column.includes('->>')?row[column.split('->>')[0]]?.[column.split('->>')[1]]:row[column];
  return {tables,rpc:async()=>({data:null}),from(table){
    const rows=tables[table],filters=[];let op='select',value;
    const run=()=>{
      if(op==='insert'){const row={id:'row'+rows.length,status:'pending',started_at:new Date().toISOString(),ended_at:null,...structuredClone(value)};rows.push(row);return [row];}
      const found=rows.filter(r=>filters.every(f=>f(r)));
      if(op==='update')found.forEach(r=>Object.assign(r,structuredClone(value)));
      return found;
    };
    const chain={select:()=>chain,order:()=>chain,eq:(c,v)=>(filters.push(r=>get(r,c)===v),chain),is:(c,v)=>(filters.push(r=>(get(r,c)??null)===v),chain),
      insert(v){op='insert';value=v;return chain;},update(v){op='update';value=v;return chain;},
      single:async()=>({data:run()[0]}),maybeSingle:async()=>({data:run()[0]||null}),then(done){done({data:run()});}};
    return chain;
  }};
}
const config={sarvamKey:'k',exotel:{sid:'x',apiKey:'k',apiToken:'t',subdomain:'api.exotel.com',callerId:'0404',timeLimit:290},port:4000};
const service=(db,extra={})=>createCallService(db,config,{serverless:true,address:async()=>'https://site.test',log:()=>{},
  sarvam:{speak:async()=>Buffer.alloc(320),think:async()=>'ok',listen:()=>({send(){},close(){}})},
  place:async()=>({sid:'sid1'}),status:async()=>({status:'no-answer',final:true}),...extra});
function socket(){const s=new EventEmitter();s.readyState=1;s.sent=[];s.send=d=>s.sent.push(JSON.parse(d));s.close=code=>{s.closed=code??1000;};return s;}
const start=extra=>JSON.stringify({event:'start',stream_sid:'s',start:{media_format:{sample_rate:'8000'},...extra}});

test('another instance picks up the call audio, by address token or by call ID',async()=>{
  for(const how of ['token','call id']){
    const db=sharedDb();
    await service(db).start('p1','English');
    const token=db.tables.calling_webhook_events[0].payload.token;
    const s=socket();
    service(db).connect(s,how==='token'?token:'');
    s.emit('message',start({call_sid:'sid1'}));await wait(10);
    assert.ok(s.sent.some(e=>e.event==='media'),how);assert.equal(s.closed,undefined);
    assert.equal(db.tables.calling_webhook_events[0].status,'processed');
    s.emit('message',JSON.stringify({event:'stop'}));await wait(10);
  }
  const stranger=socket();
  service(sharedDb()).connect(stranger,'wrong');stranger.emit('message',start({call_sid:'nobody'}));await wait(10);
  assert.equal(stranger.closed,1008);
});

test('an unanswered call is closed when the page next asks',async()=>{
  const db=sharedDb();
  await service(db).start('p1','English');
  await service(db).reconcile();
  assert.equal(db.tables.calling_webhook_events.length,1,'a call that just started is left alone');
  db.tables.calling_calls[0].started_at=new Date(Date.now()-60000).toISOString();
  await service(db).reconcile();
  assert.ok(db.tables.calling_webhook_events.some(e=>e.event_id.startsWith('exotel:')),'saved as no answer');
});

test('End call on another instance is recorded for the instance holding the call',async()=>{
  const updates=[];
  const store={updateCall:async(id,patch,from)=>{updates.push([id,patch,from]);return id==='live'?{id}:null;}};
  const admission=createService({store,exotel:{},sarvam:{},config:{},serverless:true});
  await admission.hangUp('live');
  assert.deepEqual(updates[0][2],['in_progress']);
  await assert.rejects(()=>admission.hangUp('finished'),/not live/);
});

test('the queue endpoint needs no sign-in and exists only on serverless',async t=>{
  let ticks=0;
  for(const [tick,status] of [[async()=>{ticks++;},200],[null,401]]){
    const server=createApp({db:{},config:{origins:[]},calls:{},tick}).listen(0);
    t.after(()=>server.close());
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/tick`)).status,status);
  }
  assert.equal(ticks,1);
});
