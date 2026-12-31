import { createHmac } from 'node:crypto';

/** Reads everything the module needs from an env object (normally process.env). */
export function loadConfig(env) {
  const get = (k) => (env[k] ?? '').trim();
  const sarvamKeys = Object.keys(env)
    .filter((k) => /^SARVAM_API_KEY([_-]\d+)?$/.test(k))
    .sort()
    .map(get)
    .filter(Boolean);
  const publicUrl = get('ADMISSION_PUBLIC_URL').replace(/\/+$/, '');
  const exotel = {
    key: get('EXOTEL_API_KEY'),
    token: get('EXOTEL_API_TOKEN'),
    subdomain: get('EXOTEL_SUBDOMAIN') || 'api.exotel.com',
    sid: get('EXOTEL_SID'),
    callerId: get('EXOTEL_CALLER_ID'),
    ...(get('ADMISSION_TIME_LIMIT_SECONDS') && { timeLimit: Number(get('ADMISSION_TIME_LIMIT_SECONDS')) }),
  };
  // Unguessable path segment for the audio stream, derived so that there is no extra secret to manage.
  const streamToken = createHmac('sha256', exotel.token || 'unset').update('admission-stream').digest('hex').slice(0, 32);
  return {
    supabaseUrl: get('VITE_SUPABASE_URL').replace(/\/+$/, ''),
    supabaseSecret: get('SUPABASE_SECRET_KEY'),
    jwksUrl: get('SUPABASE_JWKS_URL'),
    allowedEmails: get('ADMISSION_ALLOWED_EMAILS').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean),
    sarvamKeys,
    exotel,
    publicUrl,
    streamToken,
    // Worked out when used, because a tunnel's address can change while the server runs.
    get streamUrl() { return `${this.publicUrl.replace(/^http/, 'ws')}/api/admission/stream/${streamToken}`; },
  };
}
