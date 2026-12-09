import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FAKE_LOGIN, startFakeCc } from '../test/fake-cc.js';
import { matchOperation, validateParams } from './allowlist.js';
import { encodeParams } from './cc-client.js';
import { ccErrorMessage, notificationsHandler } from './handlers.js';
import { redact } from './journal.js';
import { FileStore, GitHubStore, MemoryStore, setStore } from './notification-store.js';
import { route } from './router.js';
import { seal, unseal } from './session.js';

let fake;
let app;
let base;

beforeAll(async () => {
  fake = await startFakeCc({ delays: { transfer: 50, inbound: 50, release: 50 } });
  process.env.CC_BASE_URL = fake.url;
  process.env.CC_LOG_DIR = '';
  app = http.createServer((req, res) => route(req, res));
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.address().port}`;
});

afterAll(async () => {
  await fake.close();
  await new Promise((resolve) => app.close(resolve));
});

beforeEach(() => setStore(new MemoryStore()));
afterEach(() => {
  delete process.env.CC_WEBHOOK_SECRET;
});

const jsonHeaders = { 'Content-Type': 'application/json', 'x-ccx': '1' };

async function login() {
  const response = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify(FAKE_LOGIN),
  });
  expect(response.status).toBe(200);
  return response.headers.get('set-cookie').split(';')[0];
}

function cc(cookie, body, headers = jsonHeaders) {
  return fetch(`${base}/api/cc`, { method: 'POST', headers: { ...headers, Cookie: cookie }, body: JSON.stringify(body) });
}

describe('session', () => {
  it('reports signed-out state with the environment', async () => {
    const body = await (await fetch(`${base}/api/session`)).json();
    expect(body).toEqual({ authenticated: false, environment: { host: new URL(fake.url).host, name: 'Custom' } });
  });

  it('requires the console header for sign in', async () => {
    const response = await fetch(`${base}/api/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(FAKE_LOGIN),
    });
    expect(response.status).toBe(403);
  });

  it('rejects wrong credentials without a cookie', async () => {
    const response = await fetch(`${base}/api/session`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ loginId: FAKE_LOGIN.loginId, apiKey: 'wrong' }),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect((await response.json()).error).toBe('auth_failed');
  });

  it('signs in with an HttpOnly strict cookie and exposes no token', async () => {
    const response = await fetch(`${base}/api/session`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify(FAKE_LOGIN) });
    const cookie = response.headers.get('set-cookie');
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const body = await response.json();
    expect(body.authenticated).toBe(true);
    expect(body.house.id).toBe(fake.state.house.id);
    expect(JSON.stringify(body)).not.toMatch(/token|api_?key/i);
    const current = await (await fetch(`${base}/api/session`, { headers: { Cookie: cookie.split(';')[0] } })).json();
    expect(current.loginId).toBe(FAKE_LOGIN.loginId);
  });

  it('signs out and closes the Currencycloud session', async () => {
    const cookie = await login();
    const response = await fetch(`${base}/api/session`, { method: 'DELETE', headers: { 'x-ccx': '1', Cookie: cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toMatch(/Max-Age=0/);
    const after = await cc(cookie, { method: 'GET', path: '/v2/balances/find' });
    expect(after.status).toBe(401);
  });

  it('rejects tampered cookies', () => {
    const sealed = seal({ token: 't', exp: Date.now() / 1000 + 60 });
    expect(unseal(sealed).token).toBe('t');
    const tampered = `${sealed.slice(0, -2)}${sealed.endsWith('AA') ? 'BB' : 'AA'}`;
    expect(unseal(tampered)).toBeNull();
    expect(unseal(seal({ token: 't', exp: Date.now() / 1000 - 1 }))).toBeNull();
  });
});

describe('Currencycloud proxy', () => {
  it('needs a session', async () => {
    const response = await cc('', { method: 'GET', path: '/v2/balances/find' });
    expect(response.status).toBe(401);
  });

  it('refuses calls outside the allowlist', async () => {
    const cookie = await login();
    const response = await cc(cookie, { method: 'POST', path: '/v2/conversions/create' });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('operation_not_allowed');
  });

  it('returns an envelope with status, timing and data', async () => {
    const cookie = await login();
    const response = await cc(cookie, { method: 'GET', path: '/v2/balances/find', params: { scope: 'all', per_page: 50 } });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ ok: true, status: 200 });
    expect(body.durationMs).toBeGreaterThanOrEqual(0);
    expect(body.data.balances.length).toBeGreaterThan(3);
  });

  it('passes Currencycloud errors through without failing the request', async () => {
    const cookie = await login();
    const response = await cc(cookie, { method: 'POST', path: '/v2/transfers/create', params: { currency: 'USD' } });
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.status).toBe(400);
    expect(ccErrorMessage(body.data)).toMatch(/required/);
  });

  it('only allows idempotency keys on account and contact creation', async () => {
    const cookie = await login();
    const bad = await cc(cookie, { method: 'POST', path: '/v2/transfers/create', idempotencyKey: 'cbc_th_X' });
    expect(bad.status).toBe(400);
    const params = {
      account_name: 'Key Test Ltd', legal_entity_type: 'company', street: '1 Road', city: 'London', country: 'GB',
      your_reference: 'cbc_acct_KEY-1',
    };
    const first = await (await cc(cookie, { method: 'POST', path: '/v2/accounts/create', params, idempotencyKey: 'cbc_acct_KEY-1' })).json();
    const second = await (await cc(cookie, { method: 'POST', path: '/v2/accounts/create', params, idempotencyKey: 'cbc_acct_KEY-1' })).json();
    expect(first.ok).toBe(true);
    expect(second.data.id).toBe(first.data.id);
  });

  it('clears the cookie when Currencycloud ends the session', async () => {
    const cookie = await login();
    fake.state.tokens.clear();
    const response = await cc(cookie, { method: 'GET', path: '/v2/accounts/current' });
    expect(response.status).toBe(401);
    expect((await response.json()).error).toBe('session_expired');
    expect(response.headers.get('set-cookie')).toMatch(/Max-Age=0/);
  });

  it('rejects cross-site style requests without the console header', async () => {
    const cookie = await login();
    const response = await cc(cookie, { method: 'GET', path: '/v2/balances/find' }, { 'Content-Type': 'text/plain' });
    expect(response.status).toBe(403);
  });
});

describe('allowlist and encoding', () => {
  it('matches only listed operations', () => {
    expect(matchOperation('GET', '/v2/payments/0b8f5a1e-3c1d-4b5e-9a2f-1c2d3e4f5a6b/tracking_info')).toBeTruthy();
    expect(matchOperation('POST', '/v2/payments/0b8f5a1e-3c1d-4b5e-9a2f-1c2d3e4f5a6b/tracking_info')).toBeNull();
    expect(matchOperation('GET', '/v2/payments/../accounts/current')).toBeNull();
    expect(matchOperation('GET', '/v2/balances/usd')).toBeNull();
  });

  it('validates parameter names and values', () => {
    expect(validateParams({ amount: 1.5, flag: true, empty: '', list: ['a', 1] })).toEqual({ amount: '1.5', flag: 'true', list: ['a', '1'] });
    expect(() => validateParams({ 'bad name': 'x' })).toThrow();
    expect(() => validateParams({ nested: { a: 1 } })).toThrow();
  });

  it('encodes arrays the way Currencycloud expects', () => {
    expect(encodeParams({ 'expected_transaction_countries[]': ['GB', 'IN'], currency: 'USD' }).toString()).toBe(
      'expected_transaction_countries%5B%5D=GB&expected_transaction_countries%5B%5D=IN&currency=USD',
    );
    expect(encodeParams({ payment_types: ['priority'] }).toString()).toBe('payment_types%5B%5D=priority');
  });

  it('redacts secrets and personal data in the journal', () => {
    const safe = redact({ api_key: 'k', auth_token: 't', account_name: 'Acme', amount: '1.00', note: 'has k-secret' }, ['k-secret']);
    expect(safe).toEqual({ api_key: '[redacted]', auth_token: '[redacted]', account_name: '[redacted]', amount: '1.00', note: 'has [redacted]' });
  });

  it('formats both Currencycloud error shapes', () => {
    expect(ccErrorMessage({ error_code: 'x', error_messages: { base: { code: 'permission_denied', message: 'Access Denied' } } })).toBe('Access Denied');
    expect(ccErrorMessage({ error_code: 'x', error_messages: { amount: [{ code: 'c', message: 'too small' }] } })).toBe('amount: too small');
  });
});

describe('notifications', () => {
  const post = (body, headers = {}) =>
    fetch(`${base}/api/notifications`, { method: 'POST', headers: { 'Content-Type': 'text/plain', ...headers }, body });

  it('records, de-duplicates and pages notifications', async () => {
    expect((await post('')).status).toBe(400);
    for (let i = 0; i < 12; i++) {
      const response = await post(JSON.stringify({ header: { notification_type: 'n' }, body: { i } }));
      expect(response.status).toBe(201);
    }
    const repeat = await post(JSON.stringify({ header: { notification_type: 'n' }, body: { i: 0 } }));
    expect(repeat.status).toBe(200);
    expect((await repeat.json()).duplicate).toBe(true);

    const page2 = await (await fetch(`${base}/api/notifications?page=2&per_page=10`)).json();
    expect(page2.pagination).toEqual({ total_entries: 12, total_pages: 2, current_page: 2, per_page: 10 });
    expect(page2.notifications).toHaveLength(2);
    const index = await (await fetch(`${base}/api/notifications?view=index`)).json();
    expect(index.entries).toHaveLength(12);
    expect(Object.keys(index.entries[0])).toEqual(['id', 'time']);
  });

  it('limits size and methods', async () => {
    expect((await post('x'.repeat(9000))).status).toBe(413);
    const put = await fetch(`${base}/api/notifications`, { method: 'PUT', body: 'x' });
    expect(put.status).toBe(405);
    expect(put.headers.get('allow')).toBe('GET, POST');
  });

  it('verifies Currencycloud HMAC signatures when a secret is configured', async () => {
    process.env.CC_WEBHOOK_SECRET = 'webhook-secret';
    const message = '{"header":{"notification_type":"signed"},"body":{}}';
    const digest = crypto.createHmac('sha512', 'webhook-secret').update(message).digest('hex');
    expect((await post(message)).status).toBe(401);
    expect((await post(message, { 'x-hmac-digest-sha-512': 'ab'.repeat(64) })).status).toBe(401);
    expect((await post(message, { 'x-hmac-digest-sha-512': digest })).status).toBe(201);
    const list = await (await fetch(`${base}/api/notifications`)).json();
    expect(list.notifications[0].signature).toBe('valid');
  });

  it('explains when a host pre-parsed a signed body (Vercel Node helpers)', async () => {
    process.env.CC_WEBHOOK_SECRET = 'webhook-secret';
    const message = '{"header":{"notification_type":"signed"},"body":{}}';
    const digest = crypto.createHmac('sha512', 'webhook-secret').update(message).digest('hex');
    const call = async (body) => {
      const req = { method: 'POST', url: '/api/notifications', headers: { 'x-hmac-digest-sha-512': digest }, body, readableEnded: true };
      const res = {
        statusCode: 0, headersSent: false, payload: '',
        setHeader() {},
        end(chunk) { this.payload = String(chunk); this.headersSent = true; },
      };
      await notificationsHandler(req, res);
      return res;
    };
    const parsed = await call(JSON.parse(message));
    expect(parsed.statusCode).toBe(500);
    expect(JSON.parse(parsed.payload).error).toBe('raw_body_unavailable');
    expect((await call(message)).statusCode).toBe(201);
  });

  it('accepts webhooks from the fake Currencycloud', async () => {
    const webhookFake = await startFakeCc({ notifyUrl: `${base}/api/notifications`, delays: { transfer: 20 } });
    try {
      const token = crypto.randomBytes(4).toString('hex');
      webhookFake.state.tokens.set(token, webhookFake.state.contacts[0].id);
      const merchant = webhookFake.state.accounts[1];
      await fetch(`${webhookFake.url}/v2/transfers/create`, {
        method: 'POST',
        headers: { 'X-Auth-Token': token, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          source_account_id: merchant.id, destination_account_id: webhookFake.state.house.id, currency: 'USD', amount: '10',
        }),
      });
      await expect
        .poll(async () => (await (await fetch(`${base}/api/notifications`)).json()).pagination.total_entries, { timeout: 2000 })
        .toBe(2);
    } finally {
      await webhookFake.close();
    }
  });
});

describe('stores', () => {
  it('serializes concurrent file writes', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ccx-'));
    const store = new FileStore(path.join(dir, 'feed.json'), 3);
    await Promise.all(['a', 'b', 'c', 'd', 'a'].map((message) => store.add({ message, signature: 'unsigned' })));
    const entries = await store.list();
    expect(entries.map((entry) => entry.message).sort()).toHaveLength(3);
    await fs.rm(dir, { recursive: true });
  });

  it('keeps the GitHub storage contract and reads legacy entries', async () => {
    let file = [{ time: '2026-01-01T00:00:00.000Z', message: 'legacy' }];
    let sha = 'sha-1';
    let conflicts = 1;
    const fakeFetch = async (url, init = {}) => {
      if (!init.method) {
        return new Response(JSON.stringify({ sha, content: Buffer.from(JSON.stringify(file)).toString('base64') }), { status: 200 });
      }
      const body = JSON.parse(init.body);
      if (conflicts-- > 0) return new Response('{}', { status: 409 });
      expect(body.sha).toBe(sha);
      file = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8'));
      sha = `sha-${file.length}`;
      return new Response('{}', { status: 200 });
    };
    const store = new GitHubStore({ repo: 'o/r', token: 't', fetchImpl: fakeFetch, limit: 100 });
    const legacy = (await store.list())[0];
    expect(legacy.id).toMatch(/^legacy-/);
    const result = await store.add({ message: 'new', signature: 'unsigned' });
    expect(result.duplicate).toBe(false);
    expect(file).toHaveLength(2);
    expect((await store.add({ message: 'legacy', signature: 'unsigned' })).duplicate).toBe(true);
  });
});
