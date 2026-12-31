const STATUS = {
  queued: 'dialing', ringing: 'dialing', 'in-progress': 'in_progress', completed: 'completed',
  'no-answer': 'no_answer', busy: 'busy', failed: 'failed', canceled: 'no_answer',
};

export function createExotel({ key, token, subdomain, sid, callerId, timeLimit = 330 }) {
  const base = `https://${subdomain}/v1/Accounts/${sid}`;
  const authorization = 'Basic ' + Buffer.from(`${key}:${token}`).toString('base64');

  async function request(path, body) {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { authorization },
      body: body && new URLSearchParams(body),
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { /* handled below */ }
    if (!res.ok || !json?.Call) {
      throw new Error(`Exotel ${res.status}: ${json?.RestException?.Message ?? text.slice(0, 200)}`);
    }
    return json.Call;
  }

  return {
    /** Rings `phone`; when answered, Exotel connects its audio straight to `streamUrl`. No Exotel flow is involved. */
    async placeCall(phone, streamUrl) {
      const call = await request('/Calls/connect.json', {
        From: phone,
        CallerId: callerId,
        StreamUrl: streamUrl,
        StreamType: 'bidirectional',
        TimeLimit: String(timeLimit),
      });
      return call.Sid;
    },
    async getCall(callSid) {
      const c = await request(`/Calls/${encodeURIComponent(callSid)}.json`);
      return { status: STATUS[c.Status] ?? 'dialing', duration: Number(c.Duration) || null };
    },
  };
}
