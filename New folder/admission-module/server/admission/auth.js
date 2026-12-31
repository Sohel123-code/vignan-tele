import { createRemoteJWKSet, jwtVerify } from 'jose';

/**
 * Default auth: a valid Supabase login whose email is in ADMISSION_ALLOWED_EMAILS.
 * The Supabase project allows open sign-up, so a login alone is not enough.
 * Host apps can pass their own middleware to createAdmissionModule({ auth }).
 */
export function supabaseAuth({ supabaseUrl, jwksUrl, allowedEmails }) {
  const jwks = createRemoteJWKSet(new URL(jwksUrl));
  return async (req, res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return res.status(401).json({ error: 'Please sign in.' });
    let payload;
    try {
      ({ payload } = await jwtVerify(token, jwks, { issuer: `${supabaseUrl}/auth/v1`, audience: 'authenticated' }));
    } catch {
      return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    }
    if (!allowedEmails.includes(String(payload.email ?? '').toLowerCase())) {
      return res.status(403).json({ error: 'This account is not allowed to use admission calling. Add its email to ADMISSION_ALLOWED_EMAILS on the server.' });
    }
    req.user = { id: payload.sub, email: payload.email };
    next();
  };
}
