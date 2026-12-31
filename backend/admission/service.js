import { WebSocketServer } from 'ws';
import { ANALYSIS_SCHEMA, analysisMessages, buildGreeting, currentIstHour } from './prompt.js';
import { CallSession, languageName } from './session.js';
import { ACTIVE } from './store.js';

export class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** A time without an offset is India time, whatever zone the server runs in. */
export function parseIndiaTime(value) {
  if (!value) return null;
  const s = value.trim().replace(' ', 'T');
  const t = Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(s) ? s : `${s.length === 10 ? `${s}T10:00` : s}+05:30`);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

const FAILED = ['failed', 'busy', 'no_answer'];
const DONT_OVERWRITE = new Set(['do_not_call', 'wrong_number', 'not_interested', 'interested', 'callback', 'follow_up']);

// Left on a live call's row when "End call" reaches an instance that is not holding the call.
const HANG_UP = 'Ending the call...';

export function createService({ store, exotel, sarvam, config, log = console, serverless = false, background = (work) => work, hangUpCheckMs = 3000 }) {
  const sessions = new Map();     // call id -> CallSession
  const greetings = new Map();    // call id -> prepared greeting audio
  const streamed = new Set();     // calls whose audio reached us
  let ticking = false, timer, lastError;

  // ---- starting calls ----

  async function checkReady(settings) {
    if (!settings.institute_name.trim()) throw new UserError('Set the institute name in Settings before calling.');
    if (!config.sarvamKeys.length) throw new UserError('SARVAM_API_KEY is missing on the server.');
    if (!/^https:\/\//.test(config.publicUrl)) throw new UserError('The public address for call audio is not ready. If the server has just started, wait up to two minutes and try again; otherwise set ADMISSION_PUBLIC_URL (see the README).');
    const hour = currentIstHour();
    if (hour < settings.call_start_hour || hour >= settings.call_end_hour) {
      throw new UserError(`Calls are allowed only between ${settings.call_start_hour}:00 and ${settings.call_end_hour}:00 India time.`);
    }
    const ok = await fetch(`${config.publicUrl}/api/admission/health`, { signal: AbortSignal.timeout(8000) })
      .then((r) => r.json()).then((j) => j.module === 'admission').catch(() => false);
    if (!ok) throw new UserError(`${config.publicUrl} does not reach this server. Check that the tunnel or deployment is running.`);
  }

  async function queueCalls({ leadIds, target, userId }) {
    await checkReady(await store.getSettings());
    const [leads, active] = await Promise.all([store.getLeads(leadIds), store.activeCalls()]);
    const busy = new Set(active.map((c) => c.lead_id));
    const phones = leads.flatMap((l) => [l.student_phone, l.parent_phone]).filter(Boolean);
    const blocked = phones.length ? await store.suppressed(phones) : new Set();
    const rows = [], skipped = [], dialled = new Set(active.map((c) => c.phone));
    for (const lead of leads) {
      const who = target ?? (lead.student_phone ? 'student' : 'parent');
      const phone = lead[`${who}_phone`];
      const skip = (reason) => skipped.push({ name: lead.student_name, reason });
      if (!phone) skip(`No ${who} phone number`);
      else if (lead.lead_status === 'do_not_call' || blocked.has(phone)) skip('Asked not to be called');
      else if (busy.has(lead.id) || dialled.has(phone)) skip('A call is already in progress');
      else {
        dialled.add(phone);
        rows.push({ lead_id: lead.id, phone, target: who, requested_by: userId ?? null });
      }
    }
    if (rows.length) {
      try { await store.createCalls(rows); } catch (e) {
        if (e.code === '23505') throw new UserError('One of these people is already being called. Refresh and try again.', 409);
        throw e;
      }
    }
    background(tick());
    return { queued: rows.length, skipped };
  }

  async function dial(call, settings) {
    // Claiming the row first means a cancelled call is never dialled.
    if (!(await store.updateCall(call.id, { status: 'dialing', started_at: new Date().toISOString() }, ['queued']))) return;
    try {
      const lead = await store.getLead(call.lead_id);
      const text = buildGreeting(settings, lead);
      // Prepared while the phone rings, so the AI speaks the moment it is answered.
      const audio = serverless ? null : (async () => {
        const chunks = [];
        for await (const c of sarvam.speak(text, 'en-IN', settings.voice)) chunks.push(c);
        return Buffer.concat(chunks);
      })();
      audio?.catch(() => {});
      // The audio may arrive on another instance, which cannot use this prepared copy.
      if (!serverless) greetings.set(call.id, { text, audio });
      const sid = await exotel.placeCall(call.phone, config.streamUrl);
      await store.updateCall(call.id, { exotel_sid: sid });
    } catch (e) {
      log.error('[admission] could not place call:', e.message);
      await closeCall(call, 'failed', { error: e.message });
    }
  }

  /** Dials queued calls up to the limit and follows the progress of the others. */
  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const active = await store.activeCalls();
      if (!active.length) return;
      const settings = await store.getSettings();
      const running = active.filter((c) => c.status !== 'queued');
      const hour = currentIstHour();
      const open = hour >= settings.call_start_hour && hour < settings.call_end_hour;
      const queued = active.filter((c) => c.status === 'queued');
      if (!open) {
        for (const c of queued) await store.updateCall(c.id, { status: 'cancelled', error: 'Calling hours ended', ended_at: new Date().toISOString() }, ['queued']);
      }
      await Promise.all([
        ...(open ? queued.slice(0, Math.max(0, settings.max_concurrent_calls - running.length)).map((c) => dial(c, settings)) : []),
        ...running.filter((c) => c.exotel_sid && !sessions.has(c.id)).map(follow),
      ]);
    } catch (e) {
      if (e.message !== lastError) log.error('[admission] dispatcher:', e.message);
      lastError = e.message;
    } finally { ticking = false; }
  }

  async function follow(call) {
    if (streamed.has(call.id)) return; // the conversation itself will close it
    // It may be live on another instance. No call lasts six minutes there.
    if (serverless && call.status === 'in_progress') {
      if (Date.now() - Date.parse(call.started_at) > 6 * 60_000) await closeCall(call, 'failed', { error: 'The connection to this call was lost.' });
      return;
    }
    let remote;
    try { remote = await exotel.getCall(call.exotel_sid); } catch (e) { return log.warn('[admission]', e.message); }
    if (streamed.has(call.id)) return;
    if (FAILED.includes(remote.status)) await closeCall(call, remote.status);
    else if (remote.status === 'completed') {
      await closeCall(call, 'failed', {
        duration_seconds: remote.duration,
        error: 'The call was answered, but Exotel did not connect its audio to this server. Ask Exotel (hello@exotel.com) whether AgentStream voice streaming is enabled on your account.',
      });
    }
  }

  async function closeCall(call, status, patch = {}) {
    greetings.delete(call.id);
    const done = await store.updateCall(call.id, { status, ended_at: new Date().toISOString(), ...patch }, ACTIVE);
    if (!done) return;
    const lead = await store.getLead(call.lead_id);
    if (!lead) return;
    await store.updateLead(lead.id, {
      last_call_at: done.ended_at, last_call_status: status,
      ...(['busy', 'no_answer'].includes(status) && !DONT_OVERWRITE.has(lead.lead_status) && { lead_status: 'unreachable' }),
    });
  }

  // ---- the live conversation ----

  function handleStream(ws) {
    let session, starting = false;
    const timeout = setTimeout(() => !session && ws.close(), 15_000);
    ws.on('error', () => {});
    ws.on('close', () => { clearTimeout(timeout); session?.end('The caller hung up'); });
    ws.on('message', async (data) => {
      let m;
      try { m = JSON.parse(data); } catch { return; }
      if (m.event === 'media') session?.audio(Buffer.from(m.media.payload, 'base64'));
      else if (m.event === 'stop') session?.end('The caller hung up');
      else if (m.event === 'start' && !starting) {
        starting = true;
        try { session = await startSession(ws, m); } catch (e) { log.error('[admission] could not start conversation:', e.message); }
        if (!session) return ws.close();
        clearTimeout(timeout);
        if (ws.readyState !== 1) session.end('The caller hung up');
      }
    });
  }

  async function startSession(ws, message) {
    const sid = message.start?.call_sid;
    let call = null;
    // Exotel can connect a moment before the call id it returned to us is saved.
    for (let i = 0; i < 6 && sid && !call; i++) {
      if (i) await new Promise((r) => setTimeout(r, 400));
      call = await store.getCallBySid(sid);
    }
    if (!call || !ACTIVE.includes(call.status) || sessions.has(call.id) || streamed.has(call.id)) {
      log.warn('[admission] refused an audio stream for an unknown call');
      return null;
    }
    streamed.add(call.id);
    const answeredAt = new Date().toISOString();
    try {
      const [lead, settings] = await Promise.all([store.getLead(call.lead_id), store.getSettings()]);
      await store.updateCall(call.id, { status: 'in_progress', started_at: answeredAt });
      const prepared = greetings.get(call.id);
      const session = new CallSession({
        ws, call, lead, settings, sarvam, log,
        streamSid: message.stream_sid ?? message.start.stream_sid,
        greeting: prepared?.text ?? buildGreeting(settings, lead),
        greetingAudio: await prepared?.audio.catch(() => null),
        onMessage: (m) => store.saveMessages(call.id, [m]).catch((e) => log.warn('[admission] transcript:', e.message)),
        onEnd: (result) => background(finishSession({ ...call, started_at: answeredAt }, lead, result)
          .catch((e) => log.error('[admission] could not save call:', e.message))),
      });
      sessions.set(call.id, session);
      if (serverless) {
        const check = setInterval(async () => {
          if (session.ended) return clearInterval(check);
          const row = await store.getCall(call.id).catch(() => null);
          if (row?.error === HANG_UP) session.end('Ended by staff');
        }, hangUpCheckMs);
        ws.on('close', () => clearInterval(check));
      }
      greetings.delete(call.id);
      return session;
    } catch (e) {
      await closeCall(call, 'failed', { error: e.message });
      streamed.delete(call.id);
      throw e;
    }
  }

  async function finishSession(call, lead, { messages, language, error }) {
    try {
      if (messages.length) await store.saveMessages(call.id, messages);
      const spoke = messages.some((m) => m.role === 'user');
      await closeCall(call, 'completed', {
        duration_seconds: Math.round((Date.now() - new Date(call.started_at)) / 1000),
        language: spoke ? languageName(language) : null,
        summary: spoke ? null : 'The call was answered but nobody spoke.',
        error,
      });
      if (spoke) await analyse(call.id);
    } finally {
      sessions.delete(call.id);
      streamed.delete(call.id);
      tick();
    }
  }

  /** Turns the transcript into the lead's record. Also used by the "Analyse again" button. */
  async function analyse(callId) {
    const call = await store.getCall(callId);
    const [lead, messages] = await Promise.all([store.getLead(call.lead_id), store.messages(callId)]);
    if (!messages.some((m) => m.role === 'user')) throw new UserError('There is no conversation to analyse.');
    let result;
    try {
      result = await sarvam.extract(analysisMessages(lead, messages, call.started_at), ANALYSIS_SCHEMA);
    } catch (e) {
      log.error('[admission] analysis failed:', e.message);
      return store.updateCall(callId, { error: 'The conversation was saved, but its summary could not be created. Press Analyse again.' });
    }
    const { summary, callback_at, ...fields } = result;
    const callback = parseIndiaTime(callback_at);
    // Unknown answers must not erase what an earlier call established.
    const known = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== ''));
    if (!known.queries?.length) delete known.queries;
    if (known.intermediate_percentage) known.intermediate_percentage = known.intermediate_percentage.replace(/\s*%$/, '');
    // Saved first: an opt-out matters more than anything else here.
    if (result.lead_status === 'do_not_call') await store.suppress([call.phone]);
    await store.updateLead(lead.id, {
      ...known, callback_at: callback, last_summary: summary, follow_up_note: result.follow_up_required ? result.follow_up_note : null,
    });
    return store.updateCall(callId, { summary, analysis: result, error: null });
  }

  return {
    queueCalls, handleStream, analyse, tick,
    async cancelQueued() {
      const queued = (await store.activeCalls()).filter((c) => c.status === 'queued');
      const done = await Promise.all(queued.map((c) => store.updateCall(c.id, { status: 'cancelled', ended_at: new Date().toISOString() }, ['queued'])));
      return done.filter(Boolean).length;
    },
    async hangUp(callId) {
      const session = sessions.get(callId);
      if (session) return session.end('Ended by staff');
      if (serverless && await store.updateCall(callId, { error: HANG_UP }, ['in_progress'])) return;
      throw new UserError('This call is not live right now.', 409);
    },
    async setDoNotCall(lead, on) {
      const phones = [lead.student_phone, lead.parent_phone].filter(Boolean);
      await (on ? store.suppress(phones) : store.unsuppress(phones));
    },
    async start() {
      timer = setInterval(tick, 4000);
      // After a restart nothing in flight can be resumed. Staff decide whether to call again.
      for (const c of await store.activeCalls()) await closeCall(c, 'failed', { error: 'The server restarted during this call' });
    },
    stop() { clearInterval(timer); for (const s of sessions.values()) s.end('The server is stopping'); },
  };
}

/** Accepts only Exotel's audio stream; other WebSocket paths are left to the host app. */
export function attachStream(server, service, token) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    if (req.url.split('?')[0] !== `/api/admission/stream/${token}`) return;
    wss.handleUpgrade(req, socket, head, (ws) => service.handleStream(ws));
  });
}
