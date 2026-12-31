// The calling backend as one Vercel Function. vercel.json sends /api/* and /voice/* here.
// On a normal server (Render, your laptop) backend/index.js is used instead.
import {createServer} from 'node:http';
import {WebSocketServer} from 'ws';
import {waitUntil} from '@vercel/functions';
import {readConfig} from '../backend/lib/config.js';
import {createDatabase} from '../backend/lib/supabase.js';
import {createCallService} from '../backend/lib/calls.js';
import {createApp} from '../backend/app.js';
import {createAdmissions} from '../backend/admissions.js';

const config=readConfig();
// Exotel needs the site's public address. The backend is this site, so Vercel's own address
// wins over any PUBLIC_URL left over from another host.
const site=process.env.VERCEL_PROJECT_PRODUCTION_URL;
if(site)config.publicUrl=`https://${site}`;
config.serveFrontend=false; // Vercel serves the website itself
// A function is stopped after 300 seconds (vercel.json), so calls must end before that.
config.exotel.timeLimit=Math.min(config.exotel.timeLimit,290);

// Keeps the function alive until work started after a reply has finished.
const background=work=>{waitUntil(work);return work;};
const db=createDatabase(config);
const calls=createCallService(db,config,{serverless:true,background});
const admission=createAdmissions(db,config,{env:{...process.env,ADMISSION_PUBLIC_URL:config.publicUrl},serverless:true,background});
const tick=async()=>{
  await calls.reconcile().catch(e=>console.error('Could not check open calls:',e.message));
  await admission.tick();
};
const server=createServer(createApp({db,config,calls,admission,tick}));

// Exotel connects here with the live call audio.
const voice=new WebSocketServer({server,maxPayload:1024*1024});
voice.on('connection',(socket,request)=>{
  const {pathname}=new URL(request.url,'http://localhost');
  if(pathname===admission.streamPath)return admission.connect(socket);
  const [,route,token='']=pathname.split('/');
  if(route==='voice')return calls.connect(socket,token);
  socket.close(1008,'Unknown path');
});

export default server;
