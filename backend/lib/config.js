import dotenv from 'dotenv';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {readExotelConfig} from './exotel.js';
const localEnvironment={};
for(const relative of ['../../.env','../.env']){
  try{for(const [key,value] of Object.entries(dotenv.parse(readFileSync(fileURLToPath(new URL(relative,import.meta.url)))))){if(value.trim())localEnvironment[key]=value;}}
  catch(e){if(e.code!=='ENOENT')throw e;}
}
// Hosting environment wins; nonempty server/.env overrides root .env.
for(const [key,value] of Object.entries(localEnvironment)){if(process.env[key]===undefined)process.env[key]=value;}

// SARVAM_API_KEY first, then SARVAM_API_KEY_2, _3 ... as backups.
const sarvamKeys=env=>Object.keys(env).filter(name=>/^SARVAM_API_KEY(_\d+)?$/.test(name))
  .sort((a,b)=>(Number(a.split('_')[3])||1)-(Number(b.split('_')[3])||1)).map(name=>env[name]?.trim()).filter(Boolean);

export function readConfig(env=process.env){
  const port=Number(env.PORT||4000),keys=sarvamKeys(env);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid PORT');
  return {
    port,supabaseUrl:(env.SUPABASE_URL||env.VITE_SUPABASE_URL)?.trim(),supabaseKey:(env.SUPABASE_SERVICE_ROLE_KEY||env.SUPABASE_SECRET_KEY)?.trim(),
    // On Render one service serves the website too, unless told otherwise.
    serveFrontend:env.SERVE_FRONTEND?env.SERVE_FRONTEND==='true':Boolean(env.RENDER),
    exotel:readExotelConfig(env),sarvamKey:keys[0]||'',sarvamKeys:keys,publicUrl:env.PUBLIC_URL?.trim()||env.RENDER_EXTERNAL_URL?.trim()||'',
    origins:(env.ALLOWED_ORIGIN||'http://localhost:5173,http://127.0.0.1:5173').split(',').map(s=>s.trim()).filter(Boolean),
  };
}
