import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createApi } from './api.js';
import { LeadPanel } from './LeadPanel.jsx';
import { SettingsPage } from './SettingsPage.jsx';
import { CALL_STATUS, LEAD_STATUS, usePoll } from './shared.js';
import './admission.css';

/**
 * Admission calling. Props:
 *   getAccessToken  async () => Supabase access token of the signed-in user
 *   apiUrl          server origin; leave out when the API is on the same origin
 */
export function AdmissionModule({ apiUrl, getAccessToken }) {
  const tokenRef = useRef(getAccessToken);
  tokenRef.current = getAccessToken;
  const api = useMemo(() => createApi({ apiUrl, getAccessToken: () => tokenRef.current() }), [apiUrl]);
  const [tab, setTab] = useState('students');
  return (
    <div className="adm">
      <header className="adm-head">
        <h1>Admission calling</h1>
        <nav aria-label="Admission">
          <button aria-current={tab === 'students' ? 'page' : undefined} onClick={() => setTab('students')}>Students</button>
          <button aria-current={tab === 'settings' ? 'page' : undefined} onClick={() => setTab('settings')}>Settings</button>
        </nav>
      </header>
      {tab === 'students' ? <Students api={api} /> : <SettingsPage api={api} />}
    </div>
  );
}

/** A delete button that asks once more in place before acting. */
function Confirm({ label, name, question, onConfirm, disabled }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button className="adm-btn adm-danger" aria-label={name} disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="adm-confirm" role="group" aria-label={question}>
      {question}
      <button autoFocus className="adm-btn adm-small" onClick={() => setAsking(false)}>Cancel</button>
      <button className="adm-btn adm-small adm-danger" disabled={disabled} onClick={() => { setAsking(false); onConfirm(); }}>Yes, delete</button>
    </span>
  );
}

const TILES = [
  ['', 'All students', 'total'], ['interested', 'Interested', 'interested'],
  ['follow_ups', 'Follow-ups due', 'followUps'], ['whatsapp', 'Send on WhatsApp', 'whatsapp'],
];

function Students({ api }) {
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(new Set());
  const [openId, setOpenId] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState(null); // null while the list is closed
  const fileRef = useRef();

  useEffect(() => { const t = setTimeout(() => { setQuery(search); setPage(0); }, 300); return () => clearTimeout(t); }, [search]);
  const load = useCallback(async () => {
    const [stats, list] = await Promise.all([api.stats(), api.leads({ status: filter, search: query, page })]);
    return { stats, ...list };
  }, [api, filter, query, page]);
  const { data, error, refresh } = usePoll(load, 4000);

  const run = async (work) => {
    setBusy(true);
    setNotice(null);
    try { setNotice(await work()); } catch (e) { setNotice({ bad: true, text: e.message }); }
    setBusy(false);
    refresh();
  };
  const upload = (file) => run(async () => {
    const r = await api.upload(file);
    if (files) await loadFiles();
    const parts = [`${r.added} added`];
    if (r.duplicates) parts.push(`${r.duplicates} already in the list`);
    if (r.rejectedCount) parts.push(`${r.rejectedCount} rejected`);
    return { bad: !r.added && r.rejectedCount > 0, text: `${file.name}: ${parts.join(', ')}.`, rows: r.rejected.map((x) => `Row ${x.row}${x.name && `, ${x.name}`}: ${x.reason}`) };
  });
  const people = (n) => `${n} ${n === 1 ? 'student' : 'students'}`;
  const loadFiles = async () => setFiles((await api.uploads()).uploads);
  const deleteFile = (f) => run(async () => {
    await api.deleteUpload(f.id);
    setSelected(new Set());
    setOpenId(null);
    await loadFiles();
    return { text: `${f.file_name} and its ${people(f.students)} were deleted.` };
  });
  const deleteSelected = () => run(async () => {
    const { deleted } = await api.deleteLeads([...selected]);
    setSelected(new Set());
    setOpenId(null);
    if (files) await loadFiles();
    return { text: `${people(deleted)} deleted.` };
  });
  const call = (ids, target) => run(async () => {
    const r = await api.startCalls(ids, target);
    setSelected(new Set());
    return { bad: !r.queued, text: r.queued ? `Calling ${r.queued} ${r.queued === 1 ? 'person' : 'people'}.` : 'No calls were started.', rows: r.skipped.map((s) => `${s.name}: ${s.reason}`) };
  });
  const sample = () => run(async () => {
    const url = URL.createObjectURL(await api.sample());
    Object.assign(document.createElement('a'), { href: url, download: 'admission-students-sample.xlsx' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return null;
  });

  const leads = data?.leads ?? [];
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 50)));
  const allOn = leads.length > 0 && leads.every((l) => selected.has(l.id));
  const choose = (value) => { setFilter(value); setPage(0); setSelected(new Set()); };
  const toggle = (id) => setSelected((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });

  return (
    <main>
      <div className="adm-tiles">
        {TILES.map(([value, label, key]) => (
          <button key={key} aria-pressed={filter === value} onClick={() => choose(value)}>
            <b>{data?.stats[key] ?? '–'}</b>{label}
          </button>
        ))}
      </div>

      <div className="adm-bar">
        <input type="search" placeholder="Search name or phone" aria-label="Search name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Filter by status" value={LEAD_STATUS[filter] ? filter : ''} onChange={(e) => choose(e.target.value)}>
          <option value="">Any status</option>
          {Object.entries(LEAD_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <span className="adm-gap" />
        {data?.stats.active > 0 && <button className="adm-link" disabled={busy} onClick={() => run(async () => ({ text: `${(await api.cancelQueued()).cancelled} waiting calls cancelled. Live calls continue.` }))}>Cancel waiting calls</button>}
        <input ref={fileRef} type="file" hidden accept=".xlsx,.xls,.csv" onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) upload(f); }} />
        {selected.size > 0 && <Confirm disabled={busy} label={`Delete ${selected.size} selected`} question={`Delete ${people(selected.size)} and their call records?`} onConfirm={deleteSelected} />}
        <button className="adm-btn" aria-expanded={!!files} disabled={busy} onClick={() => (files ? setFiles(null) : run(async () => { await loadFiles(); return null; }))}>Uploaded files</button>
        <button className="adm-btn" disabled={busy} onClick={() => fileRef.current.click()}>Upload Excel</button>
        <button className="adm-btn adm-primary" disabled={busy || !selected.size} onClick={() => call([...selected])}>{selected.size ? `Call ${selected.size} selected` : 'Call selected'}</button>
      </div>

      {files && (
        <section className="adm-files" aria-label="Uploaded files">
          {files.length ? <ul>{files.map((f) => (
            <li key={f.id}>
              <span><b>{f.file_name}</b><small>{people(f.students)}, uploaded {new Date(f.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</small></span>
              <Confirm disabled={busy} label="Delete" name={`Delete ${f.file_name}`} question={`Delete this file, its ${people(f.students)} and their call records?`} onConfirm={() => deleteFile(f)} />
            </li>
          ))}</ul> : <p className="adm-muted">No files uploaded yet.</p>}
        </section>
      )}

      {(error || notice) && (
        <div role="status" className={`adm-notice ${error || notice.bad ? 'adm-bad' : ''}`}>
          <div>{error ?? notice.text}
            {!error && notice.rows?.length > 0 && <details open={notice.rows.length <= 5}><summary>Details</summary><ul>{notice.rows.map((r, i) => <li key={i}>{r}</li>)}</ul></details>}
          </div>
          {!error && <button className="adm-link" onClick={() => setNotice(null)}>Dismiss</button>}
        </div>
      )}

      {data && !leads.length ? (
        <div className="adm-empty">
          {filter || query ? <p>No students match this filter.</p> : <>
            <h2>Upload your student list</h2>
            <p>The sheet needs a Student Name column and a Student Phone or Parent Phone column. Any other columns are kept, and the AI can use them.</p>
            <button className="adm-link" onClick={sample}>Download a sample sheet</button>
          </>}
        </div>
      ) : (
        <div className="adm-table">
          <table>
            <thead><tr>
              <th><input type="checkbox" aria-label="Select everyone on this page" checked={allOn} onChange={() => setSelected(allOn ? new Set() : new Set(leads.map((l) => l.id)))} /></th>
              <th>Student</th><th>Phone</th><th>Course</th><th>Language</th><th>Interest</th><th>Status</th><th>Last call</th><th><span className="adm-sr">Call</span></th>
            </tr></thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id} className={openId === l.id ? 'adm-on' : ''}>
                  <td><input type="checkbox" aria-label={`Select ${l.student_name}`} checked={selected.has(l.id)} onChange={() => toggle(l.id)} /></td>
                  <td><button className="adm-name" onClick={() => setOpenId(l.id)}>{l.student_name}</button>{l.parent_name && <small>Parent: {l.parent_name}</small>}</td>
                  <td className="adm-num">{l.student_phone ?? l.parent_phone}{l.student_phone && l.parent_phone && <small>Parent: {l.parent_phone}</small>}</td>
                  <td>{l.preferred_course ?? '–'}</td>
                  <td>{l.preferred_language ?? '–'}</td>
                  <td>{l.interest_level ? <span className={`adm-heat adm-${l.interest_level}`}>{l.interest_level}</span> : '–'}</td>
                  <td><span className={`adm-tag adm-s-${l.lead_status}`}>{LEAD_STATUS[l.lead_status]}</span></td>
                  <td>{l.last_call_at ? <>{new Date(l.last_call_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}<small>{CALL_STATUS[l.last_call_status]}</small></> : 'Not called'}</td>
                  <td><button className="adm-btn adm-small" disabled={busy || l.lead_status === 'do_not_call'} onClick={() => { setOpenId(l.id); call([l.id]); }}>Call</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="adm-pages">
          <button className="adm-btn adm-small" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
          Page {page + 1} of {pages}
          <button className="adm-btn adm-small" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
      {openId && <LeadPanel key={openId} id={openId} api={api} onCall={call} onClose={() => setOpenId(null)} onChange={refresh} />}
    </main>
  );
}
