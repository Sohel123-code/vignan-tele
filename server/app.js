import express from 'express';
import cors from 'cors';
import multer from 'multer';
import {z} from 'zod';
import {query,rpc} from './lib/supabase.js';
import {parseCallList,sampleWorkbook,uploadName} from './lib/upload.js';
import {saveStudents} from './lib/students.js';
import {createCallService} from './lib/calls.js';
import {parentFeedbackDefaults,parentFeedbackQuestions} from '../src/parentFeedback.js';
import {fileURLToPath} from 'node:url';

const uuid=z.string().uuid();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:2*1024*1024,files:1,fields:4,fieldSize:16*1024}});
const newList=z.object({section_id:uuid,language:z.enum(['en','hi','te','ta','kn','ml','mr']).default(parentFeedbackDefaults.language)});
const fail=(status,message)=>Object.assign(new Error(message),{status});
// No calls are placed yet, so every uploaded parent is kept as a contact.
const maxContacts=200;

export function createApp({db,config,calls=createCallService(db,config)}){
  const app=express();app.disable('x-powered-by');
  app.use(cors({origin(origin,cb){cb(null,!origin||config.origins.includes(origin));},allowedHeaders:['Content-Type','Authorization'],methods:['GET','POST','OPTIONS']}));
  app.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
  app.get('/health',(_req,res)=>res.json({ok:true}));
  app.use('/api',async(req,res,next)=>{
    const token=req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if(!token)return res.status(401).json({error:'Sign in to continue.'});
    const {data,error}=await db.auth.getUser(token);
    if(error||!data?.user)return res.status(401).json({error:'Session expired. Sign in again.'});
    if(data.user.app_metadata?.role!=='admin')return res.status(403).json({error:'Admin access required.'});
    req.admin=data.user;next();
  });
  app.get('/api/calling/config',async(_req,res)=>res.json(await calls.readiness()));
  app.post('/api/calling/call',express.json({limit:'2kb'}),async(req,res)=>{
    const {contact_id,language}=z.object({contact_id:uuid,language:z.enum(['English','Telugu','Hindi']).optional()}).parse(req.body);
    res.status(202).json(await calls.start(contact_id,language));
  });
  app.get('/api/calling/sample',(_req,res)=>res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment('parent-call-list.xlsx').send(sampleWorkbook()));
  // Every uploaded Excel file, newest first.
  app.get('/api/calling/lists',async(req,res)=>{
    const id=uuid.parse(req.query.section_id);
    const campaigns=await query(db.from('calling_campaigns').select('id,calling_uploads!inner(id,campaign_id,file_name,total_rows,created_at)').eq('section_id',id).limit(100));
    res.json(campaigns.flatMap(c=>c.calling_uploads).sort((a,b)=>b.created_at.localeCompare(a.created_at)));
  });
  app.get('/api/calling/lists/:id',async(req,res)=>{
    const found=await query(db.from('calling_uploads').select('*,calling_upload_rows(*,calling_contacts(call_status,last_error))').eq('id',uuid.parse(req.params.id)).order('row_number',{referencedTable:'calling_upload_rows'}).maybeSingle());
    if(!found)throw fail(404,'Uploaded list not found.');
    res.json(found);
  });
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
    res.status(201).json({...result,students_saved,students_error});
  });
  if(config.serveFrontend){const dir=fileURLToPath(new URL('../dist/',import.meta.url));app.use(express.static(dir));app.get(/^\/(?!api(?:\/|$)).*/,(_req,res)=>res.sendFile(dir+'index.html'));}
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
