import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../backend/app.js';

const ME='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222';
function fakeDb(){
  const users=[{id:ME,email:'me@x.test',app_metadata:{role:'admin'}},{id:OTHER,email:'staff@x.test',app_metadata:{}}];
  return {users,auth:{
    getUser:async token=>({data:{user:users.find(u=>u.id===token)||null},error:null}),
    admin:{
      listUsers:async()=>({data:{users},error:null}),
      createUser:async({email,app_metadata})=>{const user={id:'33333333-3333-4333-8333-333333333333',email,app_metadata};users.push(user);return {data:{user},error:null};},
      updateUserById:async(id,{app_metadata})=>{const user=users.find(u=>u.id===id);user.app_metadata={...user.app_metadata,...app_metadata};return {data:{user},error:null};},
    }}};
}

test('admins are added and removed only with the right password',async t=>{
  const db=fakeDb();
  const checkPassword=async(email,password)=>{if(email!=='me@x.test'||password!=='right')throw Object.assign(new Error('Your password is incorrect.'),{status:403});};
  const server=createApp({db,config:{origins:[]},calls:{},checkPassword}).listen(0);
  t.after(()=>server.close());
  const call=async(path,body,token=ME)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api${path}`,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});return {status:r.status,body:await r.json()};};
  const add={email:'New@X.test',password:'longenough',your_password:'right'};
  assert.equal((await call('/admins',null,OTHER)).status,403);
  assert.equal((await call('/admins',add,OTHER)).status,403);
  assert.equal((await call('/admins',{...add,your_password:'wrong'})).status,403);
  assert.equal(db.users.length,2);
  assert.equal((await call('/admins',{...add,password:'short'})).status,400);
  const created=await call('/admins',add);
  assert.equal(created.status,201);assert.equal(created.body.email,'new@x.test');
  // An account that already exists is only promoted when that was said.
  assert.equal((await call('/admins',{email:'staff@x.test',your_password:'right'})).status,409);
  assert.equal((await call('/admins',{email:'staff@x.test',existing:true,your_password:'right'})).status,201);
  assert.equal((await call('/admins')).body.length,3);
  assert.equal((await call(`/admins/${ME}/remove`,{your_password:'right'})).status,409);
  assert.equal((await call(`/admins/${OTHER}/remove`,{your_password:'wrong'})).status,403);
  assert.equal((await call(`/admins/${OTHER}/remove`,{your_password:'right'})).status,200);
  assert.equal((await call('/admins',null,OTHER)).status,403);
});
