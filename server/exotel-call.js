// Places ONE real Exotel test call to the number given on the command line, then follows its status.
// Usage: npm run exotel:call -- 9876543210
// Free trial: Exotel only calls numbers verified in your Exotel dashboard.
import './lib/config.js'; // loads root .env and server/.env
import {readExotelConfig,exotelReadiness,placeExotelCall,getExotelCall} from './lib/exotel.js';

const POLL_MS=5000;
const MAX_WAIT_MS=10*60*1000;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

const to=process.argv[2];
const config=readExotelConfig();
const state=exotelReadiness(config);
if(!state.ready){
  console.log('Exotel setup incomplete. Add these to .env or server/.env:');
  for(const missing of state.missing)console.log('- '+missing);
  process.exit(1);
}
if(!to){
  console.log('Give the number to call: npm run exotel:call -- 9876543210');
  process.exit(1);
}

try{
  const call=await placeExotelCall(config,{to,customField:'trial-test-call'});
  console.log(`Call placed. Exotel call ID: ${call.sid}. Status: ${call.status}`);
  console.log('Answer your phone. Checking status every 5 seconds...');
  let last=call.status;
  const started=Date.now();
  let current=call;
  while(!current.final&&Date.now()-started<MAX_WAIT_MS){
    await sleep(POLL_MS);
    try{current=await getExotelCall(config,call.sid);}
    catch(e){console.log('Status check failed, retrying: '+e.message);continue;}
    if(current.status!==last){console.log('Status: '+current.status);last=current.status;}
  }
  if(!current.final){console.log('Still not finished after 10 minutes. Check the call log in the Exotel dashboard.');process.exit(1);}
  console.log('\nFinal result');
  console.log('- Status:   '+current.status);
  console.log('- Duration: '+(current.durationSeconds??'-')+' seconds');
  console.log('- Price:    '+(current.price??'-'));
  if(current.recordingUrl)console.log('- Recording available in the Exotel call log');
  process.exitCode=current.status==='completed'?0:1;
}catch(e){
  console.log(e.message);
  if(e.uncertain)console.log('The call may still have been placed. Check the Exotel call log before trying again.');
  process.exit(1);
}
