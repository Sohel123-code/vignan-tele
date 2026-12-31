import React, { useEffect, useState } from 'react';

const HINTS = {
  courses: 'B.Tech CSE, ECE, … with eligibility', fees: 'Yearly fee per course, and what it includes', scholarships: 'Who gets one, and how much',
  placements: 'Verified figures only, with the year', hostel: 'Availability, fee, food', transport: 'Bus routes and fee',
  admission_process: 'Entrance exams accepted, steps, last dates', locations: 'Where your campuses are', contact: 'Counsellor name, phone, office hours',
  infrastructure: 'Labs, library, sports, Wi-Fi',
};

export function SettingsPage({ api }) {
  const [view, setView] = useState(null);
  const [form, setForm] = useState(null);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const show = (v) => { setView(v); setForm(v.settings); };
  useEffect(() => { api.settings().then(show, (e) => setMessage({ bad: true, text: e.message })); }, [api]);
  if (!form) return message ? <p role="alert" className="adm-notice adm-bad">{message.text}</p> : <p className="adm-muted">Loading…</p>;

  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setMessage(null); };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { show(await api.saveSettings(form)); setMessage({ text: 'Saved. New calls will use these settings.' }); }
    catch (e) { setMessage({ bad: true, text: e.message }); }
    setBusy(false);
  };
  const number = (k, label, min, max) => (
    <label>{label}<input type="number" required min={min} max={max} value={form[k]} onChange={(e) => set(k, e.target.valueAsNumber || (e.target.value === '0' ? 0 : ''))} /></label>
  );

  return (
    <form className="adm-settings" onSubmit={save}>
      <section>
        <h2>The call</h2>
        <label>Institute name<input required maxLength={150} value={form.institute_name} onChange={(e) => set('institute_name', e.target.value)} /></label>
        <label>Opening words
          <textarea rows={4} required maxLength={700} value={form.greeting} onChange={(e) => set('greeting', e.target.value)} />
          <small>{'{greeting}'} becomes good morning, afternoon or evening. {'{institute}'} and {'{student}'} are filled in for each call.</small>
        </label>
        <div className="adm-cols">
          <label>Voice<select value={form.voice} onChange={(e) => set('voice', e.target.value)}>{view.voices.map((v) => <option key={v} value={v}>{v[0].toUpperCase() + v.slice(1)}</option>)}</select></label>
          {number('call_start_hour', 'Call from (hour, 0–23)', 0, 23)}
          {number('call_end_hour', 'Call until (hour, 1–24)', 1, 24)}
          {number('max_concurrent_calls', 'Calls at the same time', 1, 10)}
        </div>
      </section>
      <section>
        <h2>Verified college information</h2>
        <p className="adm-muted">The AI states only what you write here. For anything left blank it says a counsellor will confirm.</p>
        <div className="adm-knowledge">
          {Object.entries(view.topics).map(([k, label]) => (
            <label key={k}>{label}<textarea rows={4} maxLength={4000} placeholder={HINTS[k]} value={form.knowledge?.[k] ?? ''} onChange={(e) => set('knowledge', { ...form.knowledge, [k]: e.target.value })} /></label>
          ))}
        </div>
      </section>
      {!view.connection.publicUrl && <p className="adm-notice adm-bad">ADMISSION_PUBLIC_URL is not set on the server, so calls cannot be placed yet.</p>}
      <div className="adm-save">
        <button className="adm-btn adm-primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
        {message && <span role="status" className={message.bad ? 'adm-badtext' : ''}>{message.text}</span>}
      </div>
    </form>
  );
}
