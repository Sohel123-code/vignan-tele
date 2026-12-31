import { createClient } from '@supabase/supabase-js';

export const ACTIVE = ['queued', 'dialing', 'in_progress'];
export const PAGE_SIZE = 50;

/** All database access. Tables are described in supabase/migrations. */
export function createStore({ supabaseUrl, supabaseSecret }) {
  const db = createClient(supabaseUrl, supabaseSecret, { auth: { persistSession: false, autoRefreshToken: false } });
  const run = async (query) => {
    const { data, error, count } = await query;
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return count ?? data;
  };
  const stamp = () => new Date().toISOString();

  return {
    getSettings: () => run(db.from('admission_settings').select('*').eq('id', 1).single()),
    saveSettings: (patch) => run(db.from('admission_settings').update({ ...patch, updated_at: stamp() }).eq('id', 1).select().single()),

    async importLeads(upload, leads) {
      const { id } = await run(db.from('admission_uploads').insert(upload).select('id').single());
      let added = 0;
      for (let i = 0; i < leads.length; i += 500) {
        const rows = leads.slice(i, i + 500).map((l) => ({ ...l, upload_id: id }));
        added += (await run(db.from('admission_leads').upsert(rows, { onConflict: 'dedupe_key', ignoreDuplicates: true }).select('id'))).length;
      }
      await run(db.from('admission_uploads').update({ added_rows: added, duplicate_rows: upload.duplicate_rows + leads.length - added }).eq('id', id));
      return added;
    },

    async listUploads() {
      const rows = await run(db.from('admission_uploads').select('id,file_name,created_at,admission_leads(count)').order('created_at', { ascending: false }).limit(200));
      return rows.map(({ admission_leads, ...u }) => ({ ...u, students: admission_leads[0]?.count ?? 0 }));
    },
    /** Removes the file's students too; their calls and transcripts go with them. */
    async deleteUpload(id) {
      await run(db.from('admission_leads').delete().eq('upload_id', id));
      return run(db.from('admission_uploads').delete().eq('id', id).select('id').maybeSingle());
    },
    async deleteLeads(ids) {
      let n = 0;
      for (let i = 0; i < ids.length; i += 100) n += (await run(db.from('admission_leads').delete().in('id', ids.slice(i, i + 100)).select('id'))).length;
      return n;
    },

    async listLeads({ status, search, page = 0 }) {
      let q = db.from('admission_leads').select('*', { count: 'exact' });
      if (status === 'follow_ups') q = q.eq('follow_up_required', true).order('callback_at', { ascending: true, nullsFirst: false });
      else if (status === 'whatsapp') q = q.eq('whatsapp_consent', true);
      else if (status) q = q.eq('lead_status', status);
      const s = search?.replace(/[^\p{L}\p{M}\p{N} ]/gu, ' ').trim();
      if (s) q = q.or(['student_name', 'parent_name', 'student_phone', 'parent_phone'].map((c) => `${c}.ilike.*${s}*`).join(','));
      const { data, error, count } = await q.order('created_at', { ascending: false }).order('id').range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (error?.code === 'PGRST103') return { leads: [], total: 0 }; // page past the end
      if (error) throw Object.assign(new Error(error.message), { code: error.code });
      return { leads: data, total: count };
    },
    getLead: (id) => run(db.from('admission_leads').select('*').eq('id', id).maybeSingle()),
    getLeads: (ids) => run(db.from('admission_leads').select('*').in('id', ids)),
    updateLead: (id, patch) => run(db.from('admission_leads').update({ ...patch, updated_at: stamp() }).eq('id', id).select().maybeSingle()),
    async stats() {
      const leads = () => db.from('admission_leads').select('*', { count: 'exact', head: true });
      const [total, uncalled, interested, hot, followUps, whatsapp, active] = await Promise.all([
        run(leads()), run(leads().is('last_call_at', null)), run(leads().eq('lead_status', 'interested')),
        run(leads().eq('interest_level', 'hot')), run(leads().eq('follow_up_required', true)), run(leads().eq('whatsapp_consent', true)),
        run(db.from('admission_calls').select('*', { count: 'exact', head: true }).in('status', ACTIVE)),
      ]);
      return { total, uncalled, interested, hot, followUps, whatsapp, active };
    },

    createCalls: (rows) => run(db.from('admission_calls').insert(rows).select()),
    getCall: (id) => run(db.from('admission_calls').select('*').eq('id', id).maybeSingle()),
    getCallBySid: (sid) => run(db.from('admission_calls').select('*').eq('exotel_sid', sid).maybeSingle()),
    /** With `from`, updates only if the call is still in one of those states; returns null otherwise. */
    updateCall(id, patch, from) {
      let q = db.from('admission_calls').update(patch).eq('id', id);
      if (from) q = q.in('status', from);
      return run(q.select().maybeSingle());
    },
    activeCalls: () => run(db.from('admission_calls').select('*').in('status', ACTIVE).order('created_at').limit(1000)),
    callsForLead: (leadId) => run(db.from('admission_calls').select('*').eq('lead_id', leadId).order('created_at', { ascending: false }).limit(50)),

    saveMessages: (callId, messages) => run(db.from('admission_messages').upsert(
      messages.map(({ seq, role, text, language, interrupted }) => ({ call_id: callId, seq, role, text, language, interrupted })),
      { onConflict: 'call_id,seq' })),
    messages: (callId) => run(db.from('admission_messages').select('seq,role,text,language,interrupted').eq('call_id', callId).order('seq')),

    suppressed: async (phones) => new Set((await run(db.from('admission_suppressions').select('phone').in('phone', phones))).map((r) => r.phone)),
    suppress: (phones) => run(db.from('admission_suppressions').upsert(phones.map((phone) => ({ phone })), { onConflict: 'phone', ignoreDuplicates: true })),
    unsuppress: (phones) => run(db.from('admission_suppressions').delete().in('phone', phones)),
  };
}
