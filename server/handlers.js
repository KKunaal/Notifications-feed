import crypto from 'node:crypto';
import { matchOperation, validateParams } from './allowlist.js';
import { ccRequest } from './cc-client.js';
import { environmentLabel, getConfig } from './config.js';
import { HttpError, readBody, readJson, requireAppHeader, requireMethod, sendError, sendJson } from './http.js';
import { getStore } from './notification-store.js';
import { clearedSessionCookie, publicSession, readSession, sessionCookie } from './session.js';

export function ccErrorMessage(data, fallback = 'Currencycloud rejected the request.') {
  if (!data || typeof data !== 'object') return fallback;
  if (data.raw) return `${fallback} ${data.raw}`.trim();
  const lines = [];
  const messages = data.error_messages;
  if (messages && typeof messages === 'object') {
    for (const [field, value] of Object.entries(messages)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        const text = item && typeof item === 'object' ? item.message || item.code : String(item);
        lines.push(field === 'base' ? text : `${field}: ${text}`);
      }
    }
  }
  return lines.join(' · ') || data.error_code || fallback;
}

function stringField(value, name, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new HttpError(400, 'missing_field', `${name} is required.`);
  if (text.length > max) throw new HttpError(400, 'invalid_field', `${name} is too long.`);
  return text;
}

export async function sessionHandler(req, res) {
  try {
    if (!requireMethod(req, res, ['GET', 'POST', 'DELETE'])) return;
    if (req.method === 'GET') {
      const session = readSession(req);
      return sendJson(
        res,
        200,
        session ? publicSession(session) : { authenticated: false, environment: environmentLabel(getConfig().ccBaseUrl) },
      );
    }
    requireAppHeader(req);
    if (req.method === 'DELETE') {
      const session = readSession(req);
      if (session) await ccRequest({ method: 'POST', path: '/v2/authenticate/close_session', token: session.token });
      return sendJson(
        res,
        200,
        { authenticated: false, environment: environmentLabel(getConfig().ccBaseUrl) },
        { 'Set-Cookie': clearedSessionCookie(req) },
      );
    }

    const body = await readJson(req, 4096);
    const loginId = stringField(body.loginId, 'Login ID', 255);
    const apiKey = stringField(body.apiKey, 'API key', 256);
    const auth = await ccRequest({
      method: 'POST',
      path: '/v2/authenticate/api',
      params: { login_id: loginId, api_key: apiKey },
      secrets: [apiKey],
    });
    if (!auth.ok || typeof auth.data?.auth_token !== 'string') {
      if (!auth.status) return sendJson(res, 502, { error: auth.error, message: auth.message });
      const status = auth.status === 429 ? 429 : 401;
      return sendJson(res, status, {
        error: auth.status === 429 ? 'rate_limited' : 'auth_failed',
        message: ccErrorMessage(auth.data, 'Login failed.'),
        cc: { status: auth.status, error_code: auth.data?.error_code },
      });
    }

    const token = auth.data.auth_token;
    const [account, contact] = await Promise.all([
      ccRequest({ method: 'GET', path: '/v2/accounts/current', token }),
      ccRequest({ method: 'GET', path: '/v2/contacts/current', token }),
    ]);
    const now = Math.floor(Date.now() / 1000);
    const session = {
      token,
      loginId,
      house: account.ok
        ? { id: account.data.id, name: account.data.account_name, shortReference: account.data.short_reference }
        : null,
      contact: contact.ok
        ? {
            id: contact.data.id,
            name: [contact.data.first_name, contact.data.last_name].filter(Boolean).join(' '),
            accountId: contact.data.account_id,
          }
        : null,
      environment: environmentLabel(getConfig().ccBaseUrl),
      iat: now,
      exp: now + getConfig().sessionTtlSeconds,
    };
    return sendJson(res, 200, publicSession(session), { 'Set-Cookie': sessionCookie(req, session) });
  } catch (error) {
    return sendError(res, error);
  }
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{1,255}$/;

export async function ccHandler(req, res) {
  try {
    if (!requireMethod(req, res, ['POST'])) return;
    requireAppHeader(req);
    const session = readSession(req);
    if (!session) throw new HttpError(401, 'not_authenticated', 'Sign in with your Currencycloud login ID and API key.');

    const body = await readJson(req, 32 * 1024);
    const method = typeof body.method === 'string' ? body.method.toUpperCase() : '';
    const rule = matchOperation(method, body.path);
    if (!rule) throw new HttpError(400, 'operation_not_allowed', `${method} ${body.path} is not available in this console.`);
    let params;
    try {
      params = validateParams(body.params);
    } catch (error) {
      throw new HttpError(400, 'invalid_params', error.message);
    }
    let idempotencyKey;
    if (body.idempotencyKey !== undefined) {
      if (!rule.idempotent || !IDEMPOTENCY_KEY.test(String(body.idempotencyKey))) {
        throw new HttpError(400, 'invalid_idempotency_key', 'Idempotency-Key is not valid for this call.');
      }
      idempotencyKey = String(body.idempotencyKey);
    }

    const result = await ccRequest({ method, path: body.path, params, token: session.token, idempotencyKey });
    if (result.status === 401) {
      return sendJson(
        res,
        401,
        { error: 'session_expired', message: 'Your Currencycloud session has ended. Sign in again.' },
        { 'Set-Cookie': clearedSessionCookie(req) },
      );
    }
    return sendJson(res, 200, result);
  } catch (error) {
    return sendError(res, error);
  }
}

function signatureStatus(req, raw) {
  const header = req.headers['x-hmac-digest-sha-512'];
  const secret = process.env.CC_WEBHOOK_SECRET;
  if (!secret) return header ? 'unverified' : 'unsigned';
  if (!header) return 'missing';
  if (preParsedBody(req)) return 'unverifiable';
  const expected = crypto.createHmac('sha512', secret).update(raw).digest('hex');
  const given = Buffer.from(String(header).trim().toLowerCase());
  return given.length === expected.length && crypto.timingSafeEqual(given, Buffer.from(expected)) ? 'valid' : 'invalid';
}

// Vercel's Node helpers parse JSON bodies before the handler runs, so the signed bytes are gone.
function preParsedBody(req) {
  try {
    const body = req.body;
    return body !== null && typeof body === 'object' && !(body instanceof Uint8Array);
  } catch {
    return false;
  }
}

function storeFailure(res, error) {
  if (error?.unconfigured) return sendJson(res, 503, { error: 'not_configured', message: error.message });
  if (error?.busy) return sendJson(res, 503, { error: 'busy', message: error.message });
  console.error('[notifications]', error?.message || error);
  return sendJson(res, 502, { error: 'storage_unavailable', message: 'Feed storage unavailable' });
}

function positiveInt(value, fallback, max) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number) || number < 1) return fallback;
  return Math.min(number, max);
}

// Open on purpose: Currencycloud posts webhooks here without our credentials, and the feed is public.
export async function notificationsHandler(req, res) {
  try {
    if (!requireMethod(req, res, ['GET', 'POST'])) return;
    const store = getStore();
    if (req.method === 'GET') {
      const url = new URL(req.url, 'http://localhost');
      let entries;
      try {
        entries = await store.list();
      } catch (error) {
        return storeFailure(res, error);
      }
      if (url.searchParams.get('view') === 'index') {
        return sendJson(res, 200, { entries: entries.map(({ id, time }) => ({ id, time })) });
      }
      const perPage = positiveInt(url.searchParams.get('per_page'), 10, 50);
      const totalPages = Math.max(1, Math.ceil(entries.length / perPage));
      const page = Math.min(positiveInt(url.searchParams.get('page'), 1, 100000), totalPages);
      return sendJson(res, 200, {
        notifications: entries
          .slice((page - 1) * perPage, page * perPage)
          .map(({ id, time, message, signature }) => ({ id, time, message, signature })),
        pagination: { total_entries: entries.length, total_pages: totalPages, current_page: page, per_page: perPage },
      });
    }

    const raw = await readBody(req, getConfig().notificationMaxBytes);
    const message = raw.toString('utf8');
    if (!message.trim()) return sendJson(res, 400, { error: 'empty', message: 'Expected a message' });
    const signature = signatureStatus(req, raw);
    if (signature === 'unverifiable') {
      return sendJson(res, 500, {
        error: 'raw_body_unavailable',
        message: 'The host parsed the body before the signature check. On Vercel set NODEJS_HELPERS=0.',
      });
    }
    if (signature === 'invalid' || signature === 'missing') {
      return sendJson(res, 401, { error: 'bad_signature', message: 'Signature check failed' });
    }
    try {
      const { entry, duplicate } = await store.add({ message, signature });
      return sendJson(res, duplicate ? 200 : 201, { id: entry.id, time: entry.time, duplicate });
    } catch (error) {
      return storeFailure(res, error);
    }
  } catch (error) {
    return sendError(res, error);
  }
}
