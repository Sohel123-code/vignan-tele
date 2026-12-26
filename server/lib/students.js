import {query} from './supabase.js';

const score=value=>{const text=String(value??'').replace(/%$/,'').trim(),n=Number(text);return text&&n>=0&&n<=100?n:null;};
const pick=(value,allowed,fallback)=>allowed.find(a=>a.toLowerCase()===String(value??'').trim().toLowerCase())||fallback;

// Add uploaded students to the section's student list. Existing records are never overwritten.
export async function saveStudents(db,sectionId,rows){
  const seen=new Set((await query(db.from('students').select('student_id').eq('section_id',sectionId).limit(5000))).map(s=>s.student_id.trim().toLowerCase()));
  const fresh=rows.filter(r=>{const id=r.student_id.toLowerCase();if(r.reason||seen.has(id))return false;seen.add(id);return true;});
  if(fresh.length)await query(db.from('students').insert(fresh.map(r=>({
    section_id:sectionId,student_id:r.student_id,student_name:r.student_name,parent_name:r.parent_name,phone:r.phone,
    attendance:score(r.details.attendance),marks:score(r.details.marks),
    language:pick(r.details.language,['English','Telugu'],'English'),feedback_topic:pick(r.details.feedback_topic,['Class','Hostel','Bus'],'Class'),
  }))));
  return fresh.length;
}
