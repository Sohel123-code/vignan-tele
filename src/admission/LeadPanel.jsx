import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ACTIVE, CALL_STATUS, LEAD_STATUS, usePoll } from './shared.js';

const yesNo = (v) => (v === null || v === undefined ? null : v ? 'Yes' : 'No');
const when = (v) => v && new Date(v).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

export function LeadPanel({ id, api, onCall, onClose, onChange }) {
  const load = useCallback(() => api.lead(id), [api, id]);
  const { data, error, refresh } = usePoll(load, 2000);
  const [callId, setCallId] = useState(null);
  const [problem, setProblem] = useState('');
  const closeRef = useRef();

  useEffect(() => {
    closeRef.current?.focus();
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

  const act = async (work) => {
    setProblem('');
    try { await work(); } catch (e) { setProblem(e.message); }
    refresh();
    onChange();
  };
  const lead = data?.lead, calls = data?.calls ?? [];
  const live = calls.find((c) => ACTIVE.includes(c.status));
  const shown = calls.find((c) => c.id === callId) ?? calls[0];

  const facts = lead && [
    ['Spoke with', lead.respondent_type], ['Preferred language', lead.preferred_language], ['Qualification', lead.qualification],
    ['Wants admission', lead.admission_interest], ['Course', lead.preferred_course], ['Intermediate %', lead.intermediate_percentage],
    ['Entrance rank', [lead.entrance_exam, lead.entrance_rank].filter(Boolean).join(' ')], ['Location', lead.preferred_location],
    ['Campus visit', yesNo(lead.campus_visit)], ['Counsellor', yesNo(lead.wants_counsellor)], ['WhatsApp allowed', yesNo(lead.whatsapp_consent)],
    ['Call back at', when(lead.callback_at)], ['Next step', lead.follow_up_note],
    ...Object.entries(lead.extra ?? {}),
  ].filter(([, v]) => v);

  return (
    <aside className="adm-panel" role="dialog" aria-label="Student details">
      <div className="adm-panel-head">
        <div>
          <h2>{lead?.student_name ?? 'Loading…'}</h2>
          {lead?.parent_name && <p>Parent: {lead.parent_name}</p>}
        </div>
        <button ref={closeRef} className="adm-btn adm-small" onClick={onClose}>Close</button>
      </div>
      {(error || problem) && <p role="alert" className="adm-notice adm-bad">{problem || error}</p>}
      {lead && (
        <>
          <div className="adm-actions">
            {['student', 'parent'].map((who) => lead[`${who}_phone`] && (
              <button key={who} className="adm-btn adm-primary" disabled={!!live || lead.lead_status === 'do_not_call'} onClick={() => { setCallId(null); onCall([id], who); }}>
                Call {who} <span className="adm-num">{lead[`${who}_phone`]}</span>
              </button>
            ))}
          </div>
          <div className="adm-row">
            <label>Status
              <select value={lead.lead_status} onChange={(e) => act(() => api.updateLead(id, { lead_status: e.target.value }))}>
                {Object.entries(LEAD_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {lead.follow_up_required && <button className="adm-btn adm-small" onClick={() => act(() => api.updateLead(id, { follow_up_required: false }))}>Mark follow-up done</button>}
          </div>

          {facts.length > 0 && <dl className="adm-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
          {lead.queries?.length > 0 && <section><h3>Questions asked</h3><ul className="adm-queries">{lead.queries.map((q, i) => <li key={i}>{q}</li>)}</ul></section>}

          <section>
            <div className="adm-row">
              <h3>Conversation</h3>
              {calls.length > 1 && (
                <select aria-label="Choose a call" value={shown.id} onChange={(e) => setCallId(e.target.value)}>
                  {calls.map((c) => <option key={c.id} value={c.id}>{when(c.created_at)}, {CALL_STATUS[c.status]}</option>)}
                </select>
              )}
            </div>
            {shown ? <Conversation key={shown.id} call={shown} api={api} act={act} /> : <p className="adm-muted">No calls yet.</p>}
          </section>
        </>
      )}
    </aside>
  );
}

function Conversation({ call, api, act }) {
  const active = ACTIVE.includes(call.status);
  const load = useCallback(() => api.call(call.id), [api, call.id, call.status]);
  const { data } = usePoll(load, active ? 1200 : 30_000);
  const messages = data?.messages ?? [];
  const endRef = useRef();
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (active) endRef.current?.scrollIntoView({ block: 'nearest' }); }, [messages.length, messages.at(-1)?.text]);

  return (
    <div>
      <p className="adm-callinfo">
        <span className={`adm-tag adm-c-${call.status}`}>{CALL_STATUS[call.status]}</span>
        {call.duration_seconds != null && `${Math.floor(call.duration_seconds / 60)}:${String(call.duration_seconds % 60).padStart(2, '0')}`}
        {call.language && <span>{call.language}</span>}
        <span>To {call.target}</span>
        {call.status === 'in_progress' && <button className="adm-btn adm-small adm-danger" onClick={() => act(() => api.hangUp(call.id))}>End call</button>}
      </p>
      {call.error && <p className="adm-notice adm-bad">{call.error}</p>}
      {call.summary && <p className="adm-summary">{call.summary}</p>}
      {call.status === 'completed' && !call.analysis && messages.some((m) => m.role === 'user') && (
        <p className="adm-muted">{call.error ? '' : 'Writing the summary… '}
          {call.error && <button className="adm-btn adm-small" disabled={busy} onClick={async () => { setBusy(true); await act(() => api.analyse(call.id)); setBusy(false); }}>{busy ? 'Analysing…' : 'Analyse again'}</button>}
        </p>
      )}
      <ol className="adm-chat" aria-live={active ? 'polite' : 'off'}>
        {messages.map((m) => (
          <li key={m.seq} className={m.role === 'assistant' ? 'adm-ai' : 'adm-person'} lang={m.language ?? undefined}>
            <small lang="en">{m.role === 'assistant' ? 'AI assistant' : 'Caller'}{m.interrupted && ', interrupted'}</small>{m.text}
          </li>
        ))}
      </ol>
      {active && !messages.length && <p className="adm-muted">{call.status === 'queued' ? 'Waiting for a free line.' : 'Ringing. The conversation appears here once it is answered.'}</p>}
      <div ref={endRef} />
    </div>
  );
}
