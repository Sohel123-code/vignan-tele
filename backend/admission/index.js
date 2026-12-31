import express from 'express';
import { loadConfig } from './config.js';
import { supabaseAuth } from './auth.js';
import { createExotel } from './exotel.js';
import { createSarvam } from './sarvam.js';
import { createStore, PAGE_SIZE } from './store.js';
import { attachStream, createService, UserError } from './service.js';
import { ImportError, parseLeads, sampleWorkbook } from './import.js';
import { KNOWLEDGE_TOPICS } from './prompt.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const STATUSES = ['new', 'interested', 'follow_up', 'callback', 'not_interested', 'wrong_number', 'do_not_call', 'unreachable'];
const VOICES = ['ishita', 'priya', 'kavya', 'shreya', 'neha'];

/**
 * The admission calling module. In a host Express app:
 *   const admission = createAdmissionModule({ env: process.env });
 *   app.use('/api/admission', admission.router);   // before any catch-all route
 *   admission.attach(httpServer);
 * `auth` replaces the default sign-in check. `store`, `exotel` and `sarvam` can be replaced in tests.
 */
export function createAdmissionModule({ env = process.env, auth, log = console, serverless = false, background = (work) => work, ...parts } = {}) {
  const config = loadConfig(env);
  const store = parts.store ?? createStore(config);
  const service = createService({
    store, config, log, serverless, background,
    exotel: parts.exotel ?? createExotel(config.exotel),
    sarvam: parts.sarvam ?? createSarvam(config.sarvamKeys),
  });
  const router = express.Router();
  // Express 4 does not catch errors from async handlers, so pass them on explicitly. Harmless in Express 5.
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const add = router[method].bind(router);
    router[method] = (path, ...handlers) => add(path, ...handlers.map((h) => async (req, res, next) => {
      try { await h(req, res, next); } catch (e) { next(e); }
    }));
  }

  router.get('/health', (req, res) => res.json({ ok: true, module: 'admission' }));
  router.use(auth ?? supabaseAuth(config));
  router.use(express.json({ limit: '200kb' }));
  // Nothing runs between requests on serverless, so each request moves waiting calls along.
  if (serverless) router.use((req, res, next) => { background(service.tick()); next(); });
  router.param('id', (req, res, next, id) => next(UUID.test(id) ? undefined : new UserError('Not found', 404)));

  const found = (x) => { if (!x) throw new UserError('Not found', 404); return x; };

  router.get('/stats', async (req, res) => res.json(await store.stats()));

  router.get('/leads', async (req, res) => {
    const { status, search } = req.query;
    if (status && ![...STATUSES, 'follow_ups', 'whatsapp'].includes(status)) throw new UserError('Unknown filter');
    const page = Math.max(0, Number.parseInt(req.query.page, 10) || 0);
    res.json({ ...(await store.listLeads({ status, search: typeof search === 'string' ? search.slice(0, 80) : '', page })), pageSize: PAGE_SIZE });
  });

  router.get('/leads/:id', async (req, res) => {
    const [lead, calls] = await Promise.all([store.getLead(req.params.id), store.callsForLead(req.params.id)]);
    res.json({ lead: found(lead), calls });
  });

  const notInCall = async (concerned) => {
    const active = await store.activeCalls();
    const leads = active.length ? await store.getLeads([...new Set(active.map((c) => c.lead_id))].slice(0, 200)) : [];
    const busy = leads.find(concerned);
    if (busy) throw new UserError(`${busy.student_name} is being called right now. Wait for the call to finish, then delete.`, 409);
  };
  router.post('/leads/delete', async (req, res) => {
    const { leadIds } = req.body;
    if (!Array.isArray(leadIds) || !leadIds.length || leadIds.length > 1000 || !leadIds.every((x) => UUID.test(x))) throw new UserError('Select between 1 and 1,000 people.');
    await notInCall((l) => leadIds.includes(l.id));
    res.json({ deleted: await store.deleteLeads(leadIds) });
  });
  router.get('/uploads', async (req, res) => res.json({ uploads: await store.listUploads() }));
  router.delete('/uploads/:id', async (req, res) => {
    await notInCall((l) => l.upload_id === req.params.id);
    found(await store.deleteUpload(req.params.id));
    res.json({ ok: true });
  });

  router.patch('/leads/:id', async (req, res) => {
    const lead = found(await store.getLead(req.params.id));
    const patch = {};
    if (req.body.lead_status !== undefined) {
      if (!STATUSES.includes(req.body.lead_status)) throw new UserError('Unknown status');
      patch.lead_status = req.body.lead_status;
      if (patch.lead_status === 'do_not_call') await service.setDoNotCall(lead, true);
      else if (lead.lead_status === 'do_not_call') await service.setDoNotCall(lead, false);
    }
    if (typeof req.body.follow_up_required === 'boolean') patch.follow_up_required = req.body.follow_up_required;
    res.json(await store.updateLead(lead.id, patch));
  });

  router.get('/sample.xlsx', (req, res) => {
    res.attachment('admission-students-sample.xlsx').send(sampleWorkbook());
  });

  router.post('/uploads', express.raw({ type: () => true, limit: '10mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new UserError('The file is empty.');
    const parsed = parseLeads(req.body);
    if (parsed.total > 10_000) throw new UserError('Upload at most 10,000 rows at a time.');
    const added = await store.importLeads({
      file_name: String(req.query.name ?? 'upload').slice(0, 200), total_rows: parsed.total,
      duplicate_rows: parsed.duplicates, rejected: parsed.rejected.slice(0, 500), uploaded_by: req.user?.id ?? null,
    }, parsed.leads);
    res.json({
      total: parsed.total, added, duplicates: parsed.duplicates + parsed.leads.length - added,
      rejectedCount: parsed.rejected.length, rejected: parsed.rejected.slice(0, 200),
    });
  });

  router.post('/calls', async (req, res) => {
    const { leadIds, target } = req.body;
    if (!Array.isArray(leadIds) || !leadIds.length || leadIds.length > 100 || !leadIds.every((x) => UUID.test(x))) throw new UserError('Select between 1 and 100 people.');
    if (target !== undefined && !['student', 'parent'].includes(target)) throw new UserError('Unknown call target');
    res.json(await service.queueCalls({ leadIds, target, userId: req.user?.id }));
  });
  router.post('/calls/cancel-queued', async (req, res) => res.json({ cancelled: await service.cancelQueued() }));
  router.get('/calls/:id', async (req, res) => {
    const [call, messages] = await Promise.all([store.getCall(req.params.id), store.messages(req.params.id)]);
    res.json({ call: found(call), messages });
  });
  router.post('/calls/:id/hang-up', async (req, res) => { await service.hangUp(req.params.id); res.json({ ok: true }); });
  router.post('/calls/:id/analyse', async (req, res) => {
    found(await store.getCall(req.params.id));
    res.json(await service.analyse(req.params.id));
  });

  const settingsView = (settings) => ({
    settings, topics: KNOWLEDGE_TOPICS, voices: VOICES,
    connection: { publicUrl: config.publicUrl },
  });
  router.get('/settings', async (req, res) => res.json(settingsView(await store.getSettings())));
  router.put('/settings', async (req, res) => {
    const b = req.body, patch = {};
    const text = (k, max) => {
      if (b[k] === undefined) return;
      if (typeof b[k] !== 'string' || b[k].length > max) throw new UserError(`${k.replaceAll('_', ' ')} is too long`);
      patch[k] = b[k].trim();
    };
    text('institute_name', 150);
    text('greeting', 700);
    if (patch.greeting === '') throw new UserError('The greeting cannot be empty.');
    if (b.voice !== undefined) {
      if (!VOICES.includes(b.voice)) throw new UserError('Unknown voice');
      patch.voice = b.voice;
    }
    for (const [k, min, max] of [['call_start_hour', 0, 23], ['call_end_hour', 1, 24], ['max_concurrent_calls', 1, 10]]) {
      if (b[k] === undefined) continue;
      if (!Number.isInteger(b[k]) || b[k] < min || b[k] > max) throw new UserError(`${k.replaceAll('_', ' ')} must be between ${min} and ${max}`);
      patch[k] = b[k];
    }
    if (b.knowledge !== undefined) {
      patch.knowledge = Object.fromEntries(Object.keys(KNOWLEDGE_TOPICS).map((k) => [k, String(b.knowledge?.[k] ?? '').slice(0, 4000)]));
    }
    res.json(settingsView(await store.saveSettings(patch)));
  });

  router.use((req, res) => res.status(404).json({ error: 'Not found' }));
  router.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof UserError) return res.status(err.status).json({ error: err.message });
    if (err instanceof ImportError) return res.status(400).json({ error: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That file is too large. The limit is 10 MB.' });
    if (err.status === 400) return res.status(400).json({ error: 'The request was not valid.' });
    if (['PGRST205', '42P01'].includes(err.code)) return res.status(503).json({ error: 'The admission tables are missing. Run supabase/migrations/001_admission_module.sql in the Supabase SQL Editor.' });
    log.error('[admission]', err);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return {
    router,
    attach(server) {
      attachStream(server, service, config.streamToken);
      service.start().catch((e) => log.error('[admission] could not start the dispatcher:', e.message));
    },
    stop: service.stop,
    /** For hosts that accept the WebSocket themselves instead of calling attach(). */
    connect: (ws) => service.handleStream(ws),
    /** Dials waiting calls and follows the others, for hosts without a running timer. */
    tick: () => service.tick(),
    /** For tunnels whose address changes. New calls use the new address. */
    setPublicUrl(url) { config.publicUrl = url.replace(/\/+$/, ''); },
    streamPath: `/api/admission/stream/${config.streamToken}`,
  };
}
