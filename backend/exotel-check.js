// Read-only Exotel setup check: never places a call and never prints secret values.
// Usage: npm run exotel:check
import './lib/config.js'; // loads root .env and server/.env
import {readExotelConfig,exotelReadiness,checkExotelCredentials} from './lib/exotel.js';

const config=readExotelConfig();
const state=exotelReadiness(config);
if(!state.ready){
  console.log('Exotel setup incomplete. Add these to .env or server/.env:');
  for(const missing of state.missing)console.log('- '+missing);
  process.exit(1);
}
console.log('Settings: complete');
console.log(`- API host:  ${config.subdomain}`);
console.log(`- Caller ID: ${config.callerId}`);
console.log(`- Flow ID:   ${config.appId}`);
try{
  const ok=await checkExotelCredentials(config);
  console.log(ok?'Credentials: accepted by Exotel':'Credentials: REJECTED. Check EXOTEL_API_KEY, EXOTEL_API_TOKEN, EXOTEL_SID and EXOTEL_SUBDOMAIN.');
  if(!ok)process.exit(1);
  console.log('\nReady. Place a test call with: npm run exotel:call -- <your verified number>');
}catch(e){
  console.log(e.message);
  process.exit(1);
}
