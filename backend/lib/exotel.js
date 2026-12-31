// Exotel Voice v1 connector: place an outbound call into an App Bazaar flow and read its status.
// API reference: https://developer.exotel.com/api/make-a-call-api
import {normalizePhone} from './phone.js';

const FINAL_STATUSES=new Set(['completed','failed','busy','no-answer','canceled']);

export function readExotelConfig(env=process.env){
  const value=name=>env[name]?.trim()||'';
  return {
    sid:value('EXOTEL_SID'),
    apiKey:value('EXOTEL_API_KEY'),
    apiToken:value('EXOTEL_API_TOKEN'),
    subdomain:(value('EXOTEL_SUBDOMAIN')||'api.exotel.com').replace(/^https?:\/\//,'').replace(/\/+$/,''),
    callerId:value('EXOTEL_CALLER_ID'),
    appId:value('EXOTEL_APP_ID'),
    statusCallback:value('EXOTEL_STATUS_CALLBACK_URL'),
    timeLimit:Number(value('EXOTEL_TIME_LIMIT_SECONDS')||1800),
  };
}

export function exotelReadiness(config){
  const missing=[];
  if(!config.sid)missing.push('EXOTEL_SID (Account SID from Exotel > Settings > API Settings)');
  if(!config.apiKey)missing.push('EXOTEL_API_KEY');
  if(!config.apiToken)missing.push('EXOTEL_API_TOKEN');
  if(!config.callerId)missing.push('EXOTEL_CALLER_ID (your ExoPhone number)');
  if(!/^\d+$/.test(config.appId))missing.push('EXOTEL_APP_ID (numeric ID of the App Bazaar flow to play)');
  if(!['api.exotel.com','api.in.exotel.com'].includes(config.subdomain))missing.push('EXOTEL_SUBDOMAIN must be api.exotel.com or api.in.exotel.com');
  if(!Number.isInteger(config.timeLimit)||config.timeLimit<30||config.timeLimit>3600)missing.push('EXOTEL_TIME_LIMIT_SECONDS must be 30 to 3600');
  if(config.statusCallback&&!/^https:\/\//.test(config.statusCallback))missing.push('EXOTEL_STATUS_CALLBACK_URL must be an https:// address');
  return {ready:missing.length===0,missing};
}

function providerError(status,result){
  const message=result?.RestException?.Message;
  const detail=typeof message==='string'?`: ${message.replace(/[\r\n]+/g,' ').slice(0,200)}`:'';
  if(/kyc/i.test(message||''))return `Exotel blocked the call: account KYC is not complete${detail}. Finish KYC in the Exotel dashboard; your API keys are fine.`;
  if(status===401)return `Exotel rejected the API key or token (401)${detail}. Check EXOTEL_API_KEY, EXOTEL_API_TOKEN, EXOTEL_SID and EXOTEL_SUBDOMAIN.`;
  if(status===403)return `Exotel refused this action (403)${detail}. This is usually an account restriction (KYC, trial limits or permissions), not a wrong key.`;
  return `Exotel request failed (${status})${detail}`;
}

export async function exotelRequest(config,path,{method='GET',form,fetcher=fetch}={}){
  const url=`https://${config.subdomain}/v1/Accounts/${encodeURIComponent(config.sid)}${path}`;
  const headers={Authorization:'Basic '+Buffer.from(`${config.apiKey}:${config.apiToken}`).toString('base64'),Accept:'application/json'};
  let response;
  try{
    response=await fetcher(url,{method,redirect:'error',signal:AbortSignal.timeout(15000),
      headers:form?{...headers,'Content-Type':'application/x-www-form-urlencoded'}:headers,
      body:form?new URLSearchParams(form).toString():undefined});
  }catch{
    throw Object.assign(new Error('Exotel could not be reached. Check the internet connection and EXOTEL_SUBDOMAIN.'),{status:502,uncertain:method!=='GET'});
  }
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw Object.assign(new Error(providerError(response.status,result)),{status:502,providerStatus:response.status});
  if(!result)throw Object.assign(new Error('Exotel returned an unreadable response.'),{status:502,uncertain:method!=='GET'});
  return result;
}

// Calls `to` and, when answered, streams the call audio both ways to streamUrl (no App Bazaar flow).
export async function placeStreamCall(config,{to,streamUrl,customField},fetcher=fetch){
  const phone=normalizePhone(to);
  if(!phone)throw Object.assign(new Error('Enter a valid phone number.'),{status:400});
  const form={From:phone,CallerId:config.callerId,StreamUrl:streamUrl,StreamType:'bidirectional',TimeLimit:String(config.timeLimit)};
  if(customField)form.CustomField=String(customField).slice(0,128);
  const result=await exotelRequest(config,'/Calls/connect.json',{method:'POST',form,fetcher});
  if(!result.Call?.Sid)throw Object.assign(new Error('Exotel did not return a call ID.'),{status:502,uncertain:true});
  return {sid:result.Call.Sid};
}

// Exotel calls `to` first; when answered, the call runs the App Bazaar flow EXOTEL_APP_ID.
export async function placeExotelCall(config,{to,customField},fetcher=fetch){
  const state=exotelReadiness(config);
  if(!state.ready)throw Object.assign(new Error('Exotel setup incomplete: '+state.missing.join('; ')),{status:503});
  const phone=normalizePhone(to);
  if(!phone)throw Object.assign(new Error('Enter a valid phone number, for example 9876543210 or +919876543210.'),{status:400});
  const form={
    From:phone,
    CallerId:config.callerId,
    Url:`http://my.exotel.com/${config.sid}/exoml/start_voice/${config.appId}`,
    TimeLimit:String(config.timeLimit),
    TimeOut:'30',
  };
  if(customField)form.CustomField=String(customField).slice(0,200);
  if(config.statusCallback){form.StatusCallback=config.statusCallback;form['StatusCallbackEvents[0]']='terminal';form.StatusCallbackContentType='application/json';}
  const result=await exotelRequest(config,'/Calls/connect.json',{method:'POST',form,fetcher});
  const call=result.Call;
  if(!call?.Sid)throw Object.assign(new Error('Exotel did not return a call ID. Check the call log in the Exotel dashboard before retrying.'),{uncertain:true});
  return summarizeExotelCall(call);
}

export async function getExotelCall(config,callSid,fetcher=fetch){
  const result=await exotelRequest(config,`/Calls/${encodeURIComponent(callSid)}.json`,{fetcher});
  if(!result.Call?.Sid)throw Object.assign(new Error('Exotel returned no call details.'),{status:502});
  return summarizeExotelCall(result.Call);
}

// Read-only: looks up a call ID that cannot exist. 401/403 means the credentials are wrong;
// any other answer (normally 404) means Exotel accepted them. Never places a call.
export async function checkExotelCredentials(config,fetcher=fetch){
  try{await exotelRequest(config,'/Calls/credential-check-0000.json',{fetcher});return true;}
  catch(e){
    if(e.providerStatus===401||e.providerStatus===403)return false;
    if(e.providerStatus)return true;
    throw e;
  }
}

export function summarizeExotelCall(call){
  const status=String(call.Status||'unknown').toLowerCase();
  const number=value=>value==null||value===''?null:Number(value);
  return {
    sid:call.Sid,
    status,
    final:FINAL_STATUSES.has(status),
    to:call.To??null,
    from:call.From??null,
    startTime:call.StartTime??null,
    endTime:call.EndTime??null,
    durationSeconds:number(call.Duration),
    price:number(call.Price),
    recordingUrl:call.RecordingUrl||null,
  };
}
