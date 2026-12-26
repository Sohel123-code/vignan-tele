import * as XLSX from 'xlsx';
import {normalizePhone} from './phone.js';
import {callListColumns} from '../../src/callListFormat.js';

const bad=message=>Object.assign(new Error(message),{status:400});
const text=value=>String(value??'').trim();
// "Parent / Guardian Phone" and "parent_guardian_phone" are the same column.
const header=value=>text(value).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,'_').replace(/^_|_$/g,'');
// A parent/guardian column always wins over a generic one, and a student's own
// number (student_phone) is never treated as the number to call.
const phoneHeaders=[/^(parents?|guardians?|parent_guardian|parent_or_guardian)_(phone|mobile|contact)(_(number|no))?$/,/^(phone|mobile|number)(_(number|no))?$/];
const nameHeaders=[/^(parents?|guardians?|parent_guardian|parent_or_guardian)_name$/,/^name$/];
const locate=(headers,patterns)=>patterns.map(p=>headers.findIndex(h=>p.test(h))).find(i=>i>=0)??-1;

// Returns every non-empty row; a row that cannot be called carries a `reason`.
export function parseCallList(buffer){
  let workbook;
  try{workbook=XLSX.read(buffer,{type:'buffer',sheetRows:202});}catch{throw bad('Cannot read this Excel file.');}
  const sheet=workbook.Sheets[workbook.SheetNames[0]];
  if(!sheet)throw bad('The workbook has no worksheet.');
  const table=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',blankrows:true});
  if(table.length>201)throw bad('Maximum 200 rows per upload.');
  const headers=(table[0]||[]).map(header);
  const named=headers.filter(Boolean);
  if(new Set(named).size!==named.length)throw bad('Column names must be unique.');
  const at={student_id:headers.indexOf('student_id'),student_name:headers.indexOf('student_name'),parent_name:locate(headers,nameHeaders),parent_phone:locate(headers,phoneHeaders)};
  const missing=Object.keys(at).filter(key=>at[key]<0);
  if(missing.length)throw bad(`Missing columns: ${missing.join(', ')}. Download the Excel format and use its headings.`);
  const rows=[];
  table.slice(1).forEach((values,i)=>{
    if(values.every(v=>text(v)===''))return;
    const field=key=>text(values[at[key]]).slice(0,150);
    const row={row:i+2,student_id:field('student_id'),student_name:field('student_name'),parent_name:field('parent_name'),phone_as_entered:field('parent_phone')};
    const details=Object.fromEntries(headers.flatMap((h,k)=>h&&k!==at.parent_phone&&k!==at.parent_name?[[h,text(values[k]).slice(0,2000)]]:[]));
    const phone=normalizePhone(row.phone_as_entered);
    const empty=['student_id','student_name','parent_name'].filter(key=>!row[key]);
    // Parents are called on Indian mobile numbers only.
    const problems=[...empty.map(key=>`${key} is empty`),...(/^\+91[6-9]\d{9}$/.test(phone||'')?[]:['Invalid parent phone number'])];
    rows.push({...row,phone:problems.length?null:phone,details:{...details,parent_name:row.parent_name},reason:problems.join('; ')||null});
  });
  if(!rows.length)throw bad('Add at least one student below the headings.');
  if(rows.every(r=>r.reason))throw bad(`No usable rows, so nothing was saved. ${rows.slice(0,5).map(r=>`Row ${r.row}: ${r.reason}`).join('. ')}.`);
  return rows;
}
// Multer reads multipart file names as latin1; restore names typed in other scripts.
export function uploadName(name){return (/^[\x00-\xff]*$/.test(name)?Buffer.from(name,'latin1').toString('utf8'):name).slice(0,255);}
export function sampleWorkbook(){
  const sheet=XLSX.utils.aoa_to_sheet([callListColumns.map(c=>c.key),callListColumns.map(c=>c.example)]);
  sheet['!cols']=callListColumns.map(c=>({wch:Math.max(c.key.length,c.example.length)+3}));
  const workbook=XLSX.utils.book_new();XLSX.utils.book_append_sheet(workbook,sheet,'Parents');
  return XLSX.write(workbook,{type:'buffer',bookType:'xlsx'});
}
