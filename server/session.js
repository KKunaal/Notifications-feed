import crypto from 'node:crypto';
import { getConfig } from './config.js';
import { HttpError, isHttps, parseCookies, serializeCookie } from './http.js';

export const SESSION_COOKIE = 'ccx_session';
let localSecret;

function sessionKey() {
  const secret = process.env.SESSION_SECRET;
  if (secret) {
    if (secret.length < 32) {
      throw new HttpError(500, 'session_secret_too_short', 'SESSION_SECRET must be at least 32 characters.');
    }
    return crypto.createHash('sha256').update(secret).digest();
  }
  if (getConfig().onVercel) {
    throw new HttpError(500, 'session_secret_missing', 'Set SESSION_SECRET (32+ characters) for this deployment.');
  }
  // Local runs: sessions last until the server restarts.
  localSecret ??= crypto.randomBytes(32);
  return localSecret;
}

export function seal(payload) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

export function unseal(value) {
  try {
    const raw = Buffer.from(String(value), 'base64url');
    if (raw.length < 29) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', sessionKey(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const text = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    const payload = JSON.parse(text);
    if (!payload || typeof payload.token !== 'string' || !(payload.exp > Date.now() / 1000)) return null;
    return payload;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    return null;
  }
}

export function readSession(req) {
  const value = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  return value ? unseal(value) : null;
}

export function sessionCookie(req, payload) {
  return serializeCookie(SESSION_COOKIE, seal(payload), {
    maxAge: getConfig().sessionTtlSeconds,
    secure: isHttps(req),
  });
}

export function clearedSessionCookie(req) {
  return serializeCookie(SESSION_COOKIE, '', { maxAge: 0, secure: isHttps(req) });
}

export function publicSession(session) {
  return {
    authenticated: true,
    loginId: session.loginId,
    house: session.house,
    contact: session.contact,
    environment: session.environment,
    expiresAt: new Date(session.exp * 1000).toISOString(),
  };
}
