// Connects the admission calling module (server/admission) to this portal.
import {createAdmissionModule} from './admission/index.js';
import {publicUrl} from './lib/calls.js';

// Same rule as the rest of the portal: only a signed-in admin.
export const adminOnly=db=>async(req,res,next)=>{
  const token=req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!token)return res.status(401).json({error:'Sign in to continue.'});
  const {data,error}=await db.auth.getUser(token);
  if(error||!data?.user)return res.status(401).json({error:'Session expired. Sign in again.'});
  if(data.user.app_metadata?.role!=='admin')return res.status(403).json({error:'Admin access required.'});
  req.user={id:data.user.id,email:data.user.email};next();
};

export function createAdmissions(db,config,{env=process.env,address=publicUrl,...parts}={}){
  const admin=adminOnly(db);
  const module=createAdmissionModule({
    env:{...env,...(parts.serverless&&{ADMISSION_TIME_LIMIT_SECONDS:'290'}),VITE_SUPABASE_URL:config.supabaseUrl,SUPABASE_SECRET_KEY:config.supabaseKey},
    // Without ADMISSION_PUBLIC_URL, call audio uses the same address as feedback calls (PUBLIC_URL or ngrok).
    auth:async(req,res,next)=>{
      try{
        await admin(req,res,async()=>{
          if(!env.ADMISSION_PUBLIC_URL?.trim()){const url=await address(config);if(url)module.setPublicUrl(url);}
          next();
        });
      }catch(e){next(e);}
    },
    ...parts,
  });
  return module;
}
