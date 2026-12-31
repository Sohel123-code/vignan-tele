import * as XLSX from 'xlsx';
import * as codepages from 'xlsx/dist/cpexcel.full.mjs';

XLSX.set_cptable(codepages); // needed for old .xls files with Indian-language text

// Header names people actually use, compared without spaces, case or punctuation.
const HEADERS = {
  student_name: ['studentname', 'nameofthestudent', 'nameofstudent', 'candidatename', 'student', 'name', 'fullname'],
  parent_name: ['parentname', 'fathername', 'fathersname', 'mothername', 'mothersname', 'guardianname', 'parent', 'father', 'nameoftheparent', 'parentguardianname'],
  student_phone: ['studentphone', 'studentphonenumber', 'studentphoneno', 'studentmobile', 'studentmobilenumber', 'studentmobileno', 'studentcontact', 'studentnumber', 'studentcontactnumber', 'phone', 'phonenumber', 'phoneno', 'mobile', 'mobilenumber', 'mobileno', 'contact', 'contactnumber', 'contactno'],
  parent_phone: ['parentphone', 'parentphonenumber', 'parentphoneno', 'parentmobile', 'parentmobilenumber', 'parentmobileno', 'parentcontact', 'parentnumber', 'parentcontactnumber', 'fatherphone', 'fatherphonenumber', 'fathermobile', 'fathermobilenumber', 'fathermobileno', 'fathercontact', 'fathernumber', 'motherphone', 'mothermobile', 'guardianphone', 'guardianmobile'],
};
const squash = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Indian mobile to +91XXXXXXXXXX, or null. */
export function normalizePhone(value) {
  let d = String(value ?? '').split(/[,/;]/)[0].replace(/\D/g, '');
  if (d.length === 14 && d.startsWith('0091')) d = d.slice(4);
  else if (d.length === 13 && d.startsWith('091')) d = d.slice(3);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

export class ImportError extends Error {}

/** Reads .xlsx, .xls or .csv. Returns { total, leads, duplicates, rejected: [{ row, name, reason }] }. */
export function parseLeads(buffer) {
  let rows;
  try {
    const book = XLSX.read(buffer, { type: 'buffer', codepage: 65001 });
    const sheet = book.Sheets[book.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: true, blankrows: true });
  } catch {
    throw new ImportError('This file could not be read. Upload an .xlsx, .xls or .csv file.');
  }

  // The header may sit below a title row.
  let columns, headerRow = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cells = rows[i].map(squash);
    const found = {};
    for (const [field, names] of Object.entries(HEADERS)) {
      const at = names.map((n) => cells.indexOf(n)).find((x) => x >= 0);
      if (at !== undefined) found[field] = at;
    }
    if (found.student_name !== undefined && (found.student_phone ?? found.parent_phone) !== undefined) {
      columns = found; headerRow = i; break;
    }
  }
  if (!columns) throw new ImportError('Could not find the columns. The sheet needs a "Student Name" column and a "Student Phone" or "Parent Phone" column.');

  const used = new Set(Object.values(columns));
  const leads = new Map(), rejected = [];
  let total = 0, duplicates = 0;
  rows.slice(headerRow + 1).forEach((r, i) => {
    if (r.every((c) => String(c).trim() === '')) return;
    total++;
    const cell = (f) => (columns[f] === undefined ? '' : String(r[columns[f]] ?? '').trim());
    const row = headerRow + i + 2, name = cell('student_name').slice(0, 120);
    const student_phone = normalizePhone(cell('student_phone')), parent_phone = normalizePhone(cell('parent_phone'));
    if (!name) return rejected.push({ row, name: '', reason: 'Student name is missing' });
    if (!student_phone && !parent_phone) {
      const given = cell('student_phone') || cell('parent_phone');
      return rejected.push({ row, name, reason: given ? `"${given.slice(0, 30)}" is not a valid Indian mobile number` : 'Phone number is missing' });
    }
    const extra = {};
    rows[headerRow].forEach((h, c) => {
      const key = String(h).trim().slice(0, 60), v = String(r[c] ?? '').trim().slice(0, 200);
      if (key && v && !used.has(c) && Object.keys(extra).length < 20) extra[key] = v;
    });
    const dedupe_key = `${name.toLowerCase().replace(/\s+/g, ' ')}|${student_phone ?? parent_phone}`;
    if (leads.has(dedupe_key)) { duplicates++; return; }
    leads.set(dedupe_key, { dedupe_key, student_name: name, parent_name: cell('parent_name').slice(0, 120) || null, student_phone, parent_phone, extra });
  });
  return { total, leads: [...leads.values()], duplicates, rejected };
}

export function sampleWorkbook() {
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Student Name', 'Parent Name', 'Student Phone', 'Parent Phone', 'City'],
    ['Example Student', 'Example Parent', '9000000001', '9000000002', 'Visakhapatnam'],
  ]);
  sheet['!cols'] = [22, 22, 16, 16, 18].map((wch) => ({ wch }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Students');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}
