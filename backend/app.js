import express from 'express';
import cors from 'cors';
import multer from 'multer';
import {z} from 'zod';
import {query,rpc} from './lib/supabase.js';
import {parseCallList,sampleWorkbook,uploadName} from './lib/upload.js';
import {saveStudents} from './lib/students.js';
import {listStudents,contactForStudent,contactsForSection,listQuestions,addQuestion,updateQuestion,deleteQuestion} from './lib/roster.js';
import {createCallService} from './lib/calls.js';
import {listAdmins,addAdmin,removeAdmin,passwordCheck} from './lib/admins.js';
import {parentFeedbackDefaults,parentFeedbackQuestions} from './lib/parentFeedback.js';
import {fileURLToPath} from 'node:url';

const uuid=z.string().uuid();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:2*1024*1024,files:1,fields:4,fieldSize:16*1024}});
const newList=z.object({section_id:uuid,language:z.enum(['en','hi','te','ta','kn','ml','mr']).default(parentFeedbackDefaults.language)});
const question=z.object({section_id:uuid,question_text:z.string().transform(t=>t.replace(/\s+/g,' ').trim()).pipe(z.string().min(1,'Enter a question.').max(500,'Keep the question within 500 characters.'))});
const fail=(status,message)=>Object.assign(new Error(message),{status});
// No calls are placed yet, so every uploaded parent is kept as a contact.
const maxContacts=200;

export function createApp({db,config,calls=createCallService(db,config),admission=null,checkPassword=passwordCheck(config),tick=null}){
  const app=express();app.disable('x-powered-by');
  app.use(cors({origin(origin,cb){cb(null,!origin||config.origins.includes(origin));},allowedHeaders:['Content-Type','Authorization'],methods:['GET','POST','PUT','PATCH','DELETE','OPTIONS']}));
  app.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
  app.get('/health',(_req,res)=>res.json({ok:true}));
  // The database calls this while calls are waiting (supabase/vercel-tick.sql). It takes no input
  // and only moves on calls an admin already queued, so it needs no sign-in.
  if(tick)app.get('/api/tick',async(_req,res)=>{await tick();res.json({ok:true});});
  // Admission calling signs users in itself, and its health check must stay open.
  if(admission)app.use('/api/admission',admission.router);
  app.use('/api',async(req,res,next)=>{
    const token=req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if(!token)return res.status(401).json({error:'Sign in to continue.'});
    const {data,error}=await db.auth.getUser(token);
    if(error||!data?.user)return res.status(401).json({error:'Session expired. Sign in again.'});
    if(data.user.app_metadata?.role!=='admin')return res.status(403).json({error:'Admin access required.'});
    req.admin=data.user;next();
  });
  // Admin access. Changing it needs the signed-in admin's password again.
  const yourPassword=z.string().min(1,'Enter your password.').max(200);
  app.get('/api/admins',async(_req,res)=>res.json(await listAdmins(db)));
  app.post('/api/admins',express.json({limit:'2kb'}),async(req,res)=>{
    const body=z.object({email:z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
      password:z.string().max(72).refine(p=>!p||p.length>=8,'Use a password of at least 8 characters.').default(''),
      existing:z.boolean().default(false),your_password:yourPassword}).parse(req.body);
    await checkPassword(req.admin.email,body.your_password);
    res.status(201).json(await addAdmin(db,body));
  });
  app.post('/api/admins/:id/remove',express.json({limit:'2kb'}),async(req,res)=>{
    const {your_password}=z.object({your_password:yourPassword}).parse(req.body);
    await checkPassword(req.admin.email,your_password);
    res.json(await removeAdmin(db,uuid.parse(req.params.id),req.admin.id));
  });
  app.get('/api/calling/config',async(_req,res)=>res.json(await calls.readiness()));
  // Calls are placed from the section's saved student list.
  app.get('/api/calling/students',async(req,res)=>{
    const sectionId=uuid.parse(req.query.section_id);
    await calls.reconcile?.().catch(e=>console.error('Could not check open calls:',e.message));
    res.json(await listStudents(db,sectionId));
  });
  app.post('/api/calling/call',express.json({limit:'2kb'}),async(req,res)=>{
    const {student_id,language}=z.object({student_id:uuid,language:z.enum(['English','Telugu','Hindi']).optional()}).parse(req.body);
    const {contactId,records}=await contactForStudent(db,student_id,req.admin.id);
    res.status(202).json(await calls.start(contactId,language,records));
  });
  // Rings every parent of the section at once. Ten requests at a time go to Exotel;
  // the calls themselves all run together.
  app.post('/api/calling/call-all',express.json({limit:'2kb'}),async(req,res)=>{
    const {section_id,language,skip_completed}=z.object({section_id:uuid,language:z.enum(['English','Telugu','Hindi']).optional(),skip_completed:z.boolean().default(true)}).parse(req.body);
    const state=await calls.readiness();
    if(!state.ready)throw fail(503,'Calling setup is incomplete: '+state.missing.join('; '));
    const contacts=await contactsForSection(db,section_id,req.admin.id,{skipCompleted:skip_completed});
    const failed=[];let started=0;
    for(let i=0;i<contacts.length;i+=10){
      await Promise.all(contacts.slice(i,i+10).map(async({contactId,records,parent})=>{
        try{await calls.start(contactId,language,records);started++;}
        catch(e){failed.push({parent,error:e.status?e.message:'The call could not be started.'});if(!e.status)console.error('Call failed to start:',e.message);}
      }));
    }
    res.status(202).json({total:contacts.length,started,failed});
  });
  // The questions asked in every call to a section.
  app.get('/api/calling/questions',async(req,res)=>res.json(await listQuestions(db,uuid.parse(req.query.section_id),req.admin.id)));
  app.post('/api/calling/questions',express.json({limit:'4kb'}),async(req,res)=>{
    const {section_id,question_text}=question.parse(req.body);
    res.status(201).json(await addQuestion(db,section_id,question_text,req.admin.id));
  });
  app.put('/api/calling/questions/:id',express.json({limit:'4kb'}),async(req,res)=>{
    const {section_id,question_text}=question.parse(req.body);
    res.json(await updateQuestion(db,section_id,uuid.parse(req.params.id),question_text));
  });
  app.delete('/api/calling/questions/:id',async(req,res)=>res.json(await deleteQuestion(db,uuid.parse(req.query.section_id),uuid.parse(req.params.id))));
  app.get('/api/calling/sample',(_req,res)=>res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('parent-call-list.xlsx').send(sampleWorkbook()));
  // Parse first: an unreadable or wrongly formatted sheet must not touch the database.
  app.post('/api/calling/import',upload.single('file'),async(req,res)=>{
    const {section_id,language}=newList.parse(req.body||{});
    if(!req.file||!(/\.xlsx?$/i.test(req.file.originalname)))throw fail(400,'Choose an .xlsx or .xls file.');
    const rows=parseCallList(req.file.buffer);
    const fileName=uploadName(req.file.originalname);
    const campaign={section_id,language,name:fileName.replace(/\.xlsx?$/i,'').slice(0,150)||parentFeedbackDefaults.name,intro_message:parentFeedbackDefaults.intro};
    // The database still expects a question script; the defaults are stored for the future voice agent.
    const result=await rpc(db,'calling_import',{p_campaign:null,p_data:{campaign,questions:parentFeedbackQuestions,rows,file_name:fileName,actor:req.admin.id,max_contacts:maxContacts}});
    let students_saved=0,students_error=null;
    try{students_saved=await saveStudents(db,section_id,rows);}
    catch(e){console.error('Student list save failed:',e.code||e.message);students_error='The list was saved, but students could not be added to the Students tab. Upload the file again to retry.';}
    const rejected=rows.filter(r=>r.reason).map(r=>({row:r.row,reason:r.reason}));
    res.status(201).json({...result,students_saved,students_error,rejected});
  });
  if(config.serveFrontend){const dir=fileURLToPath(new URL('../frontend/dist/',import.meta.url));app.use(express.static(dir));app.get(/^\/(?!api(?:\/|$)).*/,(_req,res)=>res.sendFile(dir+'index.html'));}
  app.use((_req,res)=>res.status(404).json({error:'API route not found.'}));
  app.use((error,_req,res,_next)=>{
    if(error instanceof z.ZodError)return res.status(400).json({error:error.issues.map(i=>i.message).join(' ')});
    if(error instanceof multer.MulterError)return res.status(400).json({error:'Upload one Excel file, at most 2 MB.'});
    if(error.code==='22023')return res.status(409).json({error:error.message});
    if([502,503].includes(error.status))return res.status(error.status).json({error:error.message});
    if(error.status&&error.status<500)return res.status(error.status).json({error:error.message});
    if(['42P01','42703','42883','PGRST200','PGRST202','PGRST204','PGRST205'].includes(error.code))return res.status(503).json({error:'Run the updated supabase/calling.sql in the Supabase SQL Editor.'});
    res.status(500).json({error:'The request could not be saved. Check the backend database configuration.'});
  });
  return app;
}
