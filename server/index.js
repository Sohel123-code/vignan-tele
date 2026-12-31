import {WebSocketServer} from 'ws';
import {readConfig} from './lib/config.js';
import {createDatabase} from './lib/supabase.js';
import {createCallService} from './lib/calls.js';
import {createApp} from './app.js';
import {createAdmissions} from './admissions.js';
const config=readConfig();
const db=createDatabase(config);
const calls=createCallService(db,config);
const admission=createAdmissions(db,config);
const server=createApp({db,config,calls,admission}).listen(config.port,()=>{
  console.log(`Calling API listening on port ${config.port}`);
  calls.recover().catch(e=>console.error('Could not close interrupted calls: '+e.message));
});
admission.attach(server);
// Exotel connects here with the live call audio.
const voice=new WebSocketServer({noServer:true,maxPayload:256*1024});
server.on('upgrade',(request,socket,head)=>{
  const url=new URL(request.url,'http://localhost');
  if(url.pathname===admission.streamPath)return; // handled by admission calling
  const [,route,token='']=url.pathname.split('/');
  if(route!=='voice')return socket.destroy();
  console.log('Voice stream connected.');
  voice.handleUpgrade(request,socket,head,ws=>calls.connect(ws,token));
});
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{calls.stop();admission.stop();server.close();process.exit(0);});
