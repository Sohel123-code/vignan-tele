/** Client for /api/admission. `getAccessToken` returns the signed-in user's Supabase access token. */
export function createApi({ apiUrl = '', getAccessToken }) {
  async function request(path, { method = 'GET', body, raw } = {}) {
    const token = await getAccessToken();
    let res;
    try {
      res = await fetch(`${apiUrl.replace(/\/+$/, '')}/api/admission${path}`, {
        method,
        headers: {
          ...(token && { authorization: `Bearer ${token}` }),
          ...(body && { 'content-type': raw ? 'application/octet-stream' : 'application/json' }),
        },
        body: raw ? body : body && JSON.stringify(body),
      });
    } catch {
      throw new Error('Cannot reach the server. Check that it is running.');
    }
    if (res.ok) return res;
    const { error } = await res.json().catch(() => ({}));
    throw new Error(error ?? `The server returned an error (${res.status}).`);
  }
  const json = async (...args) => (await request(...args)).json();
  return {
    stats: () => json('/stats'),
    leads: (query) => json(`/leads?${new URLSearchParams(Object.entries(query).filter(([, v]) => v))}`),
    lead: (id) => json(`/leads/${id}`),
    updateLead: (id, body) => json(`/leads/${id}`, { method: 'PATCH', body }),
    upload: (file) => json(`/uploads?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, raw: true }),
    uploads: () => json('/uploads'),
    deleteUpload: (id) => json(`/uploads/${id}`, { method: 'DELETE' }),
    deleteLeads: (leadIds) => json('/leads/delete', { method: 'POST', body: { leadIds } }),
    sample: async () => (await request('/sample.xlsx')).blob(),
    startCalls: (leadIds, target) => json('/calls', { method: 'POST', body: { leadIds, target } }),
    cancelQueued: () => json('/calls/cancel-queued', { method: 'POST' }),
    call: (id) => json(`/calls/${id}`),
    hangUp: (id) => json(`/calls/${id}/hang-up`, { method: 'POST' }),
    analyse: (id) => json(`/calls/${id}/analyse`, { method: 'POST' }),
    settings: () => json('/settings'),
    saveSettings: (body) => json('/settings', { method: 'PUT', body }),
  };
}
