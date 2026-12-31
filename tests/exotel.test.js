import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readExotelConfig,exotelReadiness,placeExotelCall,getExotelCall,summarizeExotelCall,checkExotelCredentials} from '../backend/lib/exotel.js';

const env={EXOTEL_SID:'college1',EXOTEL_API_KEY:'key',EXOTEL_API_TOKEN:'s3cr3t-tok',EXOTEL_CALLER_ID:'08047112233',EXOTEL_APP_ID:'123456'};
const config=readExotelConfig(env);
const reply=(status,body)=>async(url,init)=>{reply.last={url,init};return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});};

test('readiness lists every missing Exotel setting',()=>{
  const state=exotelReadiness(readExotelConfig({}));
  assert.equal(state.ready,false);
  for(const name of ['EXOTEL_SID','EXOTEL_API_KEY','EXOTEL_API_TOKEN','EXOTEL_CALLER_ID','EXOTEL_APP_ID'])assert.ok(state.missing.some(m=>m.startsWith(name)),name);
  assert.equal(exotelReadiness(config).ready,true);
  assert.equal(exotelReadiness(readExotelConfig({...env,EXOTEL_SUBDOMAIN:'evil.example'})).ready,false);
  assert.equal(exotelReadiness(readExotelConfig({...env,EXOTEL_STATUS_CALLBACK_URL:'http://insecure.example'})).ready,false);
});

test('placing a call posts the flow URL, caller ID and normalized number with basic auth',async()=>{
  const fetcher=reply(200,{Call:{Sid:'abc123',Status:'in-progress',To:'08047112233',From:'+919876543210'}});
  const call=await placeExotelCall(config,{to:'98765 43210',customField:'trial'},fetcher);
  assert.equal(call.sid,'abc123');
  assert.equal(call.final,false);
  const {url,init}=reply.last;
  assert.equal(url,'https://api.exotel.com/v1/Accounts/college1/Calls/connect.json');
  assert.equal(init.method,'POST');
  assert.equal(init.headers.Authorization,'Basic '+Buffer.from('key:s3cr3t-tok').toString('base64'));
  const form=new URLSearchParams(init.body);
  assert.equal(form.get('From'),'+919876543210');
  assert.equal(form.get('CallerId'),'08047112233');
  assert.equal(form.get('Url'),'http://my.exotel.com/college1/exoml/start_voice/123456');
  assert.equal(form.get('CustomField'),'trial');
  assert.equal(form.get('StatusCallback'),null);
});

test('invalid numbers and incomplete setup never reach Exotel',async()=>{
  let called=false;const fetcher=async()=>{called=true;};
  await assert.rejects(placeExotelCall(config,{to:'12345'},fetcher),/valid phone number/);
  await assert.rejects(placeExotelCall(readExotelConfig({}),{to:'9876543210'},fetcher),/setup incomplete/);
  assert.equal(called,false);
});

test('provider errors are explained without leaking credentials',async()=>{
  await assert.rejects(placeExotelCall(config,{to:'9876543210'},reply(401,{RestException:{Status:401,Message:'Authentication failed'}})),e=>/rejected the API key/.test(e.message)&&!e.message.includes('s3cr3t-tok'));
  await assert.rejects(placeExotelCall(config,{to:'9876543210'},reply(400,{RestException:{Message:'Number not verified for trial'}})),/Number not verified for trial/);
  await assert.rejects(placeExotelCall(config,{to:'9876543210'},async()=>{throw new TypeError('network');}),e=>e.uncertain===true);
});

test('call status is summarized and final states are recognized',async()=>{
  const call=await getExotelCall(config,'abc123',reply(200,{Call:{Sid:'abc123',Status:'completed',Duration:'42',Price:'0.6',RecordingUrl:'https://example.test/r.mp3'}}));
  assert.deepEqual([call.status,call.final,call.durationSeconds,call.price],['completed',true,42,0.6]);
  assert.equal(reply.last.url,'https://api.exotel.com/v1/Accounts/college1/Calls/abc123.json');
  for(const status of ['failed','busy','no-answer','canceled'])assert.equal(summarizeExotelCall({Sid:'x',Status:status}).final,true);
  for(const status of ['queued','ringing','in-progress'])assert.equal(summarizeExotelCall({Sid:'x',Status:status}).final,false);
});

test('credential check reads without placing a call',async()=>{
  assert.equal(await checkExotelCredentials(config,reply(404,{RestException:{Message:'Not found'}})),true);
  assert.equal(reply.last.init.method,'GET');
  assert.equal(await checkExotelCredentials(config,reply(401,{})),false);
});

test('a KYC refusal is reported as an account step, not a credential problem',async()=>{
  await assert.rejects(placeExotelCall(config,{to:'9876543210'},reply(403,{RestException:{Status:403,Message:'Your account is not yet KYC compliant. This is mandatory before making outbound calls.'}})),e=>/KYC is not complete/.test(e.message)&&/API keys are fine/.test(e.message));
  await assert.rejects(placeExotelCall(config,{to:'9876543210'},reply(403,{RestException:{Message:'Forbidden'}})),/account restriction/);
});
