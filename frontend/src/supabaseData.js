import {supabase} from './auth';
import {normalizeBranch, normalizeSection, normalizeSectionName, normalizeFaculty, databaseMessage} from './college.js';
import {columns,validateRows} from './data.js';

function client() {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase;
}
async function result(query) {
  const {data,error}=await query;
  if(error) throw new Error(databaseMessage(error));
  return data;
}
// .single() reports a row that is already gone, or one the database refused to change.
const update=(table,id,values,select='*')=>result(client().from(table).update(values).eq('id',id).select(select).single());
async function remove(table,id,inUse) {
  const {error}=await client().from(table).delete().eq('id',id).select('id').single();
  if(error) throw new Error(['23503','23001'].includes(error.code)?inUse:databaseMessage(error));
}
export const updateBranch=(id,name,code)=>update('branches',id,normalizeBranch(name,code));
export const deleteBranch=id=>remove('branches',id,'This branch still has sections or faculty. Delete or move them first.');
export const updateSection=(id,name)=>update('sections',id,{name:normalizeSectionName(name)});
export const deleteSection=id=>remove('sections',id,'This section still has students, feedback, saved setups or call history, so it cannot be deleted.');
export const updateStudent=(id,student)=>update('students',id,studentRow(student));
export const deleteStudent=id=>remove('students',id,'This student has attendance records, so they cannot be deleted.');
export const updateFaculty=(id,values)=>update('faculty',id,normalizeFaculty(values),'*, branches(code,name)');
export const deleteFaculty=id=>remove('faculty',id,'This faculty record is in use.');
export const deleteFeedback=id=>remove('feedback_records',id,'This feedback is in use.');
// Page all records: Supabase's default 1,000-row response limit must not hide students.
async function all(query) {
  const rows=[];
  for(let offset=0;;offset+=500) {
    const page=await result(query().range(offset,offset+499));
    rows.push(...page);
    if(page.length<500)return rows;
  }
}
export function fetchBranches() { return all(()=>client().from('branches').select('*').order('name').order('id')); }
export function addBranch(name,code) { return result(client().from('branches').insert(normalizeBranch(name,code)).select().single()); }
export function fetchSections(branchId,year) {
  return all(()=>client().from('sections').select('*').eq('branch_id',branchId).eq('year',year).order('name').order('id'));
}
export function addSection(branchId,year,name) { return result(client().from('sections').insert(normalizeSection(branchId,year,name)).select().single()); }
export function fetchStudents(sectionId) { return all(()=>client().from('students').select('*').eq('section_id',sectionId).order('student_name').order('id')); }
const check=students=>validateRows([columns,...students.map(s=>columns.map(c=>s[c]??''))],{type:'',language:'English'});
const toRow=s=>({student_id:s.student_id,student_name:s.student_name,parent_name:s.parent_name,phone:s.phone,
  attendance:s.attendance===''||s.attendance==null?null:Number(s.attendance),marks:s.marks===''||s.marks==null?null:Number(s.marks),language:s.language||'English',feedback_topic:s.feedback_topic||'Class'});
function studentRow(student) {
  const [checked]=check([student]);
  if(!checked||checked.errors.length) throw new Error(checked?checked.errors.join('. '):'Enter the student details.');
  return toRow(checked);
}
export function addStudents(sectionId,students,{replace=false}={}) {
  const checked=check(students);
  if(checked.some(s=>s.errors.length)) throw new Error('Correct the student list before saving.');
  const rows=checked.map(s=>({section_id:sectionId,...toRow(s)}));
  // One statement makes the upload atomic; existing students change only when replace is asked for.
  const table=client().from('students');
  return result(replace?table.upsert(rows,{onConflict:'section_id,student_id'}):table.insert(rows));
}
// Results of parent calls for one section, newest first.
export function fetchCallFeedback(sectionId) {
  return all(()=>client().from('calling_feedback')
    .select('id,summary,transcript,sentiment,rating,answers,recording_url,created_at,calling_calls(status,duration_seconds),calling_contacts!inner(name,phone,extra,calling_upload_rows(student_id,student_name),calling_campaigns!inner(section_id))')
    .eq('calling_contacts.calling_campaigns.section_id',sectionId).order('created_at',{ascending:false}).order('id'));
}
export function fetchFeedback(sectionId) { return all(()=>client().from('feedback_records').select('*, students(student_name,student_id)').eq('section_id',sectionId).order('created_at',{ascending:false}).order('id')); }
export function addFeedback(sectionId,studentDbId,feedbackType,content) {
  return result(client().from('feedback_records').insert({section_id:sectionId,student_id:studentDbId||null,feedback_type:feedbackType,content:content.trim()}).select().single());
}
export function updateFeedbackStatus(id,status) { return result(client().from('feedback_records').update({status}).eq('id',id).select().single()); }
export async function fetchSectionHistory(sectionId,page=0) {
  const data=await result(client().from('section_activity').select('*').eq('section_id',sectionId).order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*25,page*25+25));
  return {items:data.slice(0,25),hasMore:data.length>25};
}
export function fetchSectionCampaigns(sectionId) { return all(()=>client().from('section_campaigns').select('*').eq('section_id',sectionId).order('created_at',{ascending:false}).order('id')); }
export function saveSectionCampaign(sectionId,campaign) {
  return result(client().from('section_campaigns').insert({section_id:sectionId,name:campaign.name,type:campaign.type,student_count:campaign.students.length,details:campaign}).select().single());
}
export function fetchDashboard(days=30) {
  return result(client().rpc('college_dashboard',{period_days:days}));
}
export function fetchFaculty() {
  return all(()=>client().from('faculty').select('*, branches(code,name)').order('name').order('id'));
}
export function addFaculty(values) {
  return result(client().from('faculty').insert(normalizeFaculty(values)).select('*, branches(code,name)').single());
}
