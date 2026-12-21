import crypto from 'node:crypto';

const COOKIE = 'ft_uid';
const ONE_YEAR_S = 60 * 60 * 24 * 365;

function sign(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function readCookie(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function verify(raw, secret) {
  if (!raw) return null;
  const dot = raw.lastIndexOf('.');
  if (dot < 0) return null;
  const id = raw.slice(0, dot);
  const expected = Buffer.from(sign(id, secret));
  const given = Buffer.from(raw.slice(dot + 1));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given) ? id : null;
}

/**
 * Anonymous identity: a signed, httpOnly cookie holding a user id.
 * Ensures a users row exists. Sets req.userId.
 */
export function identity({ secret, isProd, ensureUser }) {
  return (req, res, next) => {
    let id = verify(readCookie(req.headers.cookie, COOKIE), secret);
    if (!id) {
      id = crypto.randomUUID();
      const value = `${id}.${sign(id, secret)}`;
      res.append('Set-Cookie',
        // In production the tank can be embedded on other sites, where only
        // SameSite=None cookies reach the iframe (CSRF is handled by the JSON-only guard).
        `${COOKIE}=${encodeURIComponent(value)}; Path=/; Max-Age=${ONE_YEAR_S}; HttpOnly; ${isProd ? 'SameSite=None; Secure' : 'SameSite=Lax'}`);
    }
    ensureUser(id);
    req.userId = id;
    next();
  };
}
