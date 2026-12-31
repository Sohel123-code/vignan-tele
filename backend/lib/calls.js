// Places parent calls through Exotel and stores what happened.
import {randomBytes} from 'node:crypto';
import {query,rpc} from './supabase.js';
import {exotelReadiness,placeStreamCall,getExotelCall} from './exotel.js';
import {createSarvam} from './sarvam.js';
import {runVoiceSession} from './voice.js';
import {callQuestions} from './roster.js';
import {extractionPrompt,parseExtraction} from './conversation.js';

const fail=(status,message)=>Object.assign(new Error(message),{status});

// The address Exotel can reach: PUBLIC_URL, or a running `ngrok http <port>` tunnel.
export async function publicUrl(config){
  if(config.publicUrl)return /^https:\/\//.test(config.publicUrl)?config.publicUrl.replace(/\/+$/,''):null;
  try{
    const {tunnels}=await (await fetch('http://127.0.0.1:4040/api/tunnels',{signal:AbortSignal.timeout(800)})).json();
    return tunnels.find(t=>t.public_url.startsWith('https://')&&String(t.config?.addr).endsWith(':'+config.port))?.public_url||null;
  }catch{return null;}
}

export function createCallService(db,config,{sarvam=config.sarvamKey&&createSarvam(config.sarvamKeys||config.sarvamKey),place=placeStreamCall,status=getExotelCall,address=publicUrl,pollMs=5000,log=console.error,serverless=false,background=work=>work}={}){
  // serverless: any instance may receive the call audio, so calls are saved in the database.
  const sessions=new Map(),timers=new Set();

  async function readiness(){
    // No App Bazaar flow is used, so EXOTEL_APP_ID is not required.
    const missing=exotelReadiness({...config.exotel,appId:'0'}).missing;
    if(!config.sarvamKey)missing.push('SARVAM_API_KEY');
    if(!await address(config))missing.push(`A public address for this server: run "ngrok http ${config.port}" or set PUBLIC_URL`);
    return {ready:!missing.length,missing};
  }
  async function failAttempt(attemptId,contactId,message){
    await query(db.from('calling_calls').update({status:'failed',ended_at:new Date().toISOString(),sync_error:message}).eq('id',attemptId));
    await query(db.from('calling_contacts').update({call_status:'failed',last_error:message}).eq('id',contactId));
  }
  // calling_finish saves the call and its feedback in one transaction.
  async function store(session,result){
    const event=await query(db.from('calling_webhook_events').insert({event_id:'exotel:'+session.attemptId,payload:{}}).select().single());
    await rpc(db,'calling_finish',{p_event:event.id,p_call:session.attemptId,p_result:{source:'sarvam',items:[],...result}});
  }
  async function complete(session,{transcript,parentSpoke}){
    const durationSeconds=Math.round((Date.now()-session.answeredAt)/1000);
    let extracted={};
    if(parentSpoke){try{extracted=parseExtraction(await sarvam.think(extractionPrompt(transcript),{json:true}));}catch(e){log(e.message);}}
    const {doNotCall,...fields}=extracted;
    await store(session,{...fields,transcript,durationSeconds,status:doNotCall?'do_not_call':'completed',
      summary:fields.summary||(parentSpoke?'Summary unavailable. See the transcript.':'The call was answered but the parent did not speak.')});
  }
  // Catches calls that never reach the voice stream: not answered, busy or failed.
  function watch(token,session){
    let checks=0;
    const timer=setInterval(async()=>{
      try{
        if(session.answeredAt){clearInterval(timer);timers.delete(timer);return;}
        const call=await status(config.exotel,session.sid);
        if(!call.final&&++checks<120)return;
        clearInterval(timer);timers.delete(timer);
        if(session.answeredAt)return;
        sessions.delete(token);
        if(['no-answer','busy'].includes(call.status))await store(session,{status:'no_answer',summary:call.status==='busy'?'The number was busy.':'The parent did not answer.'});
        else await failAttempt(session.attemptId,session.contactId,call.status==='completed'?'The call connected but the voice stream never reached this server. Check the public address and that Voicebot streaming is enabled in Exotel.':`Exotel reported the call as ${call.status}.`);
      }catch(e){log(e.message);}
    },pollMs*Math.max(1,Math.ceil(timers.size/10)));
    timers.add(timer);
  }
  // Current attendance from the students table, falling back to the uploaded sheet.
  async function studentRecords(contact,rows){
    const ids=[...new Set(rows.map(r=>r.student_id).filter(Boolean))],section=contact.calling_campaigns?.section_id;
    const saved=ids.length&&section?await query(db.from('students').select('student_id,attendance').eq('section_id',section).in('student_id',ids)):[];
    return [...new Map(rows.map(r=>[r.student_id,r])).values()].map(r=>({name:r.student_name,attendance:saved.find(s=>s.student_id===r.student_id)?.attendance??(r.details?.attendance||null)}));
  }
  async function start(contactId,language,given){
    const state=await readiness();
    if(!state.ready)throw fail(503,'Calling setup is incomplete: '+state.missing.join('; '));
    const contact=await query(db.from('calling_contacts').select('*,calling_upload_rows(student_id,student_name,details),calling_campaigns(section_id)').eq('id',contactId).maybeSingle());
    if(!contact)throw fail(404,'Parent not found.');
    if(await query(db.from('calling_suppressions').select('phone').eq('phone',contact.phone).maybeSingle()))throw fail(409,'This parent asked not to be called again.');
    const rows=contact.calling_upload_rows||[];
    const records=given||await studentRecords(contact,rows);
    const section=contact.calling_campaigns?.section_id;
    const questions=section?await callQuestions(db,section):undefined;
    const busy='A call to this parent is already in progress.';
    const attempt=await db.from('calling_calls').insert({contact_id:contact.id,status:'calling'}).select().single();
    if(attempt.error)throw attempt.error.code==='23505'?fail(409,busy):attempt.error;
    const marked=await db.from('calling_contacts').update({call_status:'calling',last_error:null}).eq('id',contact.id);
    if(marked.error){await failAttempt(attempt.data.id,contact.id,busy);throw marked.error.code==='23505'?fail(409,busy):marked.error;}
    const token=randomBytes(24).toString('hex');
    const session={attemptId:attempt.data.id,contactId:contact.id,details:{parent:contact.name,records,language,questions,
      students:[...new Set(records.map(r=>r.name).filter(Boolean))].join(' and ')||'your child'}};
    session.token=token;
    if(!serverless)sessions.set(token,session);
    try{
      if(serverless)await query(events().insert({event_id:'session:'+token,payload:session}));
      const base=(await address(config)).replace(/^https:/,'wss:');
      const call=await place(config.exotel,{to:contact.phone,streamUrl:`${base}/voice/${token}?sample-rate=8000`,customField:session.attemptId});
      session.sid=call.sid;
      if(serverless)await query(events().update({payload:session}).eq('event_id','session:'+token));
    }catch(e){sessions.delete(token);await failAttempt(session.attemptId,contact.id,e.message);throw e;}
    // outpero_call_id is the provider call ID column.
    await query(db.from('calling_calls').update({outpero_call_id:session.sid}).eq('id',session.attemptId));
    if(!serverless)watch(token,session);
    return {call_id:session.attemptId,status:'calling'};
  }
  function run(socket,token,session){
    sessions.delete(token);session.answeredAt=Date.now();
    if(serverless)background(forget(token).catch(e=>log(e.message)));
    runVoiceSession(socket,{sarvam,details:session.details,log,onEnd:result=>{background(complete(session,result).catch(async e=>{log('Saving the call failed: '+e.message);await failAttempt(session.attemptId,session.contactId,'The call ended but its feedback could not be saved.').catch(err=>log(err.message));}));}});
  }
  // Only the call we just placed is accepted: by the random token in the address, or, if Exotel
  // drops that, by the token or Exotel call ID in the first "start" message.
  // Saved calls live in calling_webhook_events until their audio arrives.
  const events=()=>db.from('calling_webhook_events');
  const forget=token=>query(events().update({status:'processed'}).eq('event_id','session:'+token));
  const saved=(column,value)=>query(events().select('payload').eq(column,value).maybeSingle()).then(row=>row?.payload||null);
  function connectSaved(socket,token){
    const early=[];let looking=false;
    const reject=()=>{socket.off('message',first);log('Rejected a voice connection that matches no call in progress.');socket.close(1008,'Unknown call');};
    const timer=setTimeout(reject,10000);
    async function first(data){
      early.push(data);
      if(looking)return;
      let event;try{event=JSON.parse(data);}catch{return;}
      if(event.event!=='start')return;
      looking=true;
      try{
        const sent=event.start?.custom_parameters?.token||token;
        const session=(sent&&await saved('event_id','session:'+sent))||(event.start?.call_sid&&await saved('payload->>sid',event.start.call_sid));
        clearTimeout(timer);
        if(!session)return reject();
        socket.off('message',first);
        run(socket,session.token,session);
        for(const message of early)socket.emit('message',message);
      }catch(e){log(e.message);clearTimeout(timer);reject();}
    }
    socket.on('message',first);
    socket.on('close',()=>clearTimeout(timer));
  }
  // No timers run between requests on serverless, so unanswered calls are closed when the page asks.
  async function reconcile(){
    if(!serverless)return;
    const open=await query(db.from('calling_calls').select('id,contact_id,started_at').is('ended_at',null));
    for(const call of open){
      const age=Date.now()-Date.parse(call.started_at);
      if(age<20000)continue;
      try{
        if(age>10*60000){await failAttempt(call.id,call.contact_id,'The connection to this call was lost.');continue;}
        const row=await query(events().select('status,payload').eq('payload->>attemptId',call.id).maybeSingle());
        if(!row||row.status==='processed'||!row.payload.sid)continue;
        const found=await status(config.exotel,row.payload.sid);
        if(!found.final)continue;
        await forget(row.payload.token);
        if(['no-answer','busy'].includes(found.status))await store({attemptId:call.id},{status:'no_answer',summary:found.status==='busy'?'The number was busy.':'The parent did not answer.'});
        else await failAttempt(call.id,call.contact_id,found.status==='completed'?'The call connected but the voice stream never reached this server.':`Exotel reported the call as ${found.status}.`);
      }catch(e){log(e.message);}
    }
  }
  function connect(socket,token){
    if(serverless)return connectSaved(socket,token);
    if(sessions.has(token))return run(socket,token,sessions.get(token));
    const reject=()=>{log('Rejected a voice connection that matches no call in progress.');socket.close(1008,'Unknown call');};
    const timer=setTimeout(reject,5000);
    function first(data){
      let event;try{event=JSON.parse(data);}catch{return;}
      if(event.event!=='start')return;
      clearTimeout(timer);socket.off('message',first);
      const sent=event.start?.custom_parameters?.token;
      const found=sessions.has(sent)?[sent,sessions.get(sent)]:[...sessions].find(([,s])=>s.sid&&s.sid===event.start?.call_sid);
      if(!found)return reject();
      run(socket,...found);
      socket.emit('message',data);
    }
    socket.on('message',first);
    socket.on('close',()=>clearTimeout(timer));
  }
  // Calls in progress are lost if the server stops.
  async function recover(){
    const open=await query(db.from('calling_calls').select('id,contact_id').is('ended_at',null));
    for(const call of open)await failAttempt(call.id,call.contact_id,'The server restarted during this call.');
  }
  return {readiness,start,connect,recover,reconcile,stop(){timers.forEach(clearInterval);}};
}
