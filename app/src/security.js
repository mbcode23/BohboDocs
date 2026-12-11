import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const b64url = (buf) => Buffer.from(buf).toString('base64url');

// Signed, expiring tokens: base64url(json).base64url(hmac). Used for sign-in
// cookies and for the editor's file access tokens (with different purposes).
export function signToken(secret, purpose, payload, ttlMs) {
  const body = b64url(JSON.stringify({ ...payload, p: purpose, exp: Date.now() + ttlMs }));
  return `${body}.${mac(secret, body)}`;
}

export function verifyToken(secret, purpose, token) {
  if (typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig || !safeEqual(sig, mac(secret, body))) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (payload.p !== purpose || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
  return payload;
}

export function csrfToken(secret, sessionToken) {
  return mac(secret, `csrf:${sessionToken}`);
}

export function checkCsrf(secret, sessionToken, given) {
  return typeof given === 'string' && safeEqual(given, csrfToken(secret, sessionToken));
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, saltB64, keyB64] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(key, expected);
}

function mac(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
