// Who may use the portal. An admin is a Supabase account with app_metadata.role = 'admin'.
// Only the server's secret key can change that.
import {createClient} from '@supabase/supabase-js';

const fail=(status,message)=>Object.assign(new Error(message),{status});
const view=user=>({id:user.id,email:user.email,last_sign_in_at:user.last_sign_in_at||null});

// A separate, short-lived client: signing in on the server's own client would replace its secret key.
export function passwordCheck(config){
  return async(email,password)=>{
    const client=createClient(config.supabaseUrl,config.supabaseKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const {error}=await client.auth.signInWithPassword({email,password});
    if(error)throw fail(403,error.code==='invalid_credentials'?'Your password is incorrect.':'Your password could not be checked. Try again.');
    await client.auth.signOut({scope:'local'});
  };
}

async function allUsers(db){
  const users=[];
  for(let page=1;;page++){
    const {data,error}=await db.auth.admin.listUsers({page,perPage:200});
    if(error)throw error;
    users.push(...data.users);
    if(data.users.length<200)return users;
  }
}

export async function listAdmins(db){
  return (await allUsers(db)).filter(u=>u.app_metadata?.role==='admin').map(view).sort((a,b)=>a.email.localeCompare(b.email));
}

export async function addAdmin(db,{email,password,existing}){
  const found=(await allUsers(db)).find(u=>u.email?.toLowerCase()===email);
  if(found){
    if(found.app_metadata?.role==='admin')throw fail(409,'This email already has admin access.');
    // Anyone can have registered this address, so granting it needs a clear yes.
    if(!existing)throw fail(409,'An account with this email already exists. Tick the box to give that account admin access. Its password stays as it is.');
    const {data,error}=await db.auth.admin.updateUserById(found.id,{app_metadata:{role:'admin'}});
    if(error)throw error;
    return {...view(data.user),created:false};
  }
  if(!password)throw fail(400,'Set a password of at least 8 characters for the new admin.');
  const {data,error}=await db.auth.admin.createUser({email,password,email_confirm:true,app_metadata:{role:'admin'}});
  if(error)throw fail(400,error.message);
  return {...view(data.user),created:true};
}

// The account is kept; it just stops being an admin.
export async function removeAdmin(db,id,actorId){
  if(id===actorId)throw fail(409,'You cannot remove your own admin access. Ask another admin to do it.');
  if(!(await listAdmins(db)).some(a=>a.id===id))throw fail(404,'Admin not found.');
  const {error}=await db.auth.admin.updateUserById(id,{app_metadata:{role:null}});
  if(error)throw error;
  return {id};
}
