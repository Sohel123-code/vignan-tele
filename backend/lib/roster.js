// The calling screen works from the section's own student list and saved questions.
// Both hang off one "roster" campaign per section, so nothing is shared between sections.
import {query} from './supabase.js';
import {normalizePhone} from './phone.js';
import {defaultQuestions} from './conversation.js';

export const ROSTER='__section_roster__';
export const maxQuestions=25;
// Marks a roster whose list already includes the standard questions.
const SEEDED='questions-seeded';
const fail=(status,message)=>Object.assign(new Error(message),{status});
// Supabase returns at most 1,000 rows per request.
async function all(build){
  const rows=[];
  for(let offset=0;;offset+=1000){
    const page=await query(build().range(offset,offset+999))||[];
    rows.push(...page);
    if(page.length<1000)return rows;
  }
}
const findRoster=async(db,sectionId)=>(await query(db.from('calling_campaigns').select('id,intro_message').eq('section_id',sectionId).eq('name',ROSTER).order('created_at').order('id').limit(1))||[])[0]||null;
// Requests arriving together must not create two rosters for one section.
const creating=new Map();
async function rosterId(db,sectionId,actor){
  const found=await findRoster(db,sectionId);
  if(found||actor===undefined)return found?.id||null;
  if(!creating.has(sectionId))creating.set(sectionId,(async()=>(await findRoster(db,sectionId))?.id
    ||(await query(db.from('calling_campaigns').insert({section_id:sectionId,name:ROSTER,created_by:actor}).select('id').single())).id)().finally(()=>creating.delete(sectionId)));
  return creating.get(sectionId);
}
const sectionStudents=(db,sectionId)=>all(()=>db.from('students').select('*').eq('section_id',sectionId).order('student_name').order('id'));

// Every student of the section, with the latest call status of their parent's number.
export async function listStudents(db,sectionId){
  const [students,contacts]=await Promise.all([sectionStudents(db,sectionId),
    all(()=>db.from('calling_contacts').select('id,phone,call_status,last_error,created_at,calling_campaigns!inner(section_id,name)').eq('calling_campaigns.section_id',sectionId).neq('call_status','pending').order('created_at').order('id'))]);
  // A running call wins, then calls placed from this screen, then the newest earlier upload.
  const rank=c=>c.call_status==='calling'?2:c.calling_campaigns?.name===ROSTER?1:0;
  const latest=new Map();
  for(const c of contacts){const seen=latest.get(c.phone);if(!seen||rank(c)>=rank(seen))latest.set(c.phone,c);}
  return students.map(s=>{const c=latest.get(normalizePhone(s.phone));return {...s,call_status:c?.call_status||null,last_error:c?.last_error||null};});
}

// Siblings on the same number share one contact, so their parent gets one call.
async function saveContact(db,campaign_id,phone,parent,siblings){
  const contact=await query(db.from('calling_contacts').upsert({campaign_id,phone,name:parent,extra:{student_name:siblings.map(s=>s.student_name).join(', ')}},{onConflict:'campaign_id,phone'}).select('id').single());
  return {contactId:contact.id,records:siblings.map(s=>({name:s.student_name,attendance:s.attendance}))};
}
export async function contactForStudent(db,studentId,actor){
  const student=await query(db.from('students').select('*').eq('id',studentId).maybeSingle());
  if(!student)throw fail(404,'Student not found.');
  const phone=normalizePhone(student.phone);
  if(!phone)throw fail(400,'This student has no valid parent phone number.');
  const siblings=(await sectionStudents(db,student.section_id)).filter(s=>normalizePhone(s.phone)===phone);
  return saveContact(db,await rosterId(db,student.section_id,actor),phone,student.parent_name,siblings);
}
// Every parent of the section who can be called now. Contacts are saved one at a time
// so that the section never gets a second roster.
export async function contactsForSection(db,sectionId,actor,{skipCompleted=true}={}){
  const parents=new Map();
  for(const s of await listStudents(db,sectionId)){
    const phone=normalizePhone(s.phone);
    if(!phone||['calling','do_not_call'].includes(s.call_status)||(skipCompleted&&s.call_status==='completed'))continue;
    parents.set(phone,[...(parents.get(phone)||[]),s]);
  }
  if(!parents.size)return [];
  const campaign=await rosterId(db,sectionId,actor),contacts=[];
  for(const [phone,siblings] of parents)contacts.push({...await saveContact(db,campaign,phone,siblings[0].parent_name,siblings),parent:siblings[0].parent_name});
  return contacts;
}

const savedQuestions=async(db,campaignId)=>await query(db.from('calling_questions').select('id,position,question_text').eq('campaign_id',campaignId).order('position'))||[];
// The first time a section is opened, the standard questions are saved ahead of any
// already added, so they can be edited. Deleted ones stay deleted.
export async function listQuestions(db,sectionId,actor){
  const campaign_id=await rosterId(db,sectionId,actor);
  if((await findRoster(db,sectionId))?.intro_message!==SEEDED){
    const rows=defaultQuestions.map((question_text,i)=>({campaign_id,position:i-defaultQuestions.length,question_text,answer_type:'text'}));
    await query(db.from('calling_questions').upsert(rows,{onConflict:'campaign_id,position',ignoreDuplicates:true}));
    await query(db.from('calling_campaigns').update({intro_message:SEEDED}).eq('id',campaign_id));
  }
  return savedQuestions(db,campaign_id);
}
// What a call asks. Nothing is saved here.
export async function callQuestions(db,sectionId){
  const roster=await findRoster(db,sectionId);
  const saved=roster?(await savedQuestions(db,roster.id)).map(q=>q.question_text):[];
  return roster?.intro_message===SEEDED?saved:[...defaultQuestions,...saved];
}
export async function addQuestion(db,sectionId,text,actor){
  const existing=await listQuestions(db,sectionId,actor);
  if(existing.length>=maxQuestions)throw fail(409,`A section can have up to ${maxQuestions} questions. Delete one first.`);
  const campaign_id=await rosterId(db,sectionId,actor);
  return query(db.from('calling_questions').insert({campaign_id,position:(existing.at(-1)?.position||0)+1,question_text:text,answer_type:'text'}).select('id,position,question_text').single());
}
// Changes are limited to the section's own questions.
async function changeQuestion(db,sectionId,id,change){
  const campaign_id=await rosterId(db,sectionId);
  const row=campaign_id&&await query(change(db.from('calling_questions')).eq('id',id).eq('campaign_id',campaign_id).select('id,position,question_text').maybeSingle());
  if(!row)throw fail(404,'Question not found.');
  return row;
}
export const updateQuestion=(db,sectionId,id,text)=>changeQuestion(db,sectionId,id,table=>table.update({question_text:text}));
export const deleteQuestion=(db,sectionId,id)=>changeQuestion(db,sectionId,id,table=>table.delete());
