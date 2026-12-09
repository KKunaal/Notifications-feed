import { getConfig } from './config.js';
import { journal } from './journal.js';

export function encodeParams(params = {}) {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      const key = name.endsWith('[]') ? name : `${name}[]`;
      for (const item of value) search.append(key, String(item));
    } else {
      search.append(name, String(value));
    }
  }
  return search;
}

function parseBody(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Cloudflare and gateway errors come back as HTML or plain text.
    return { raw: text.replace(/\s+/g, ' ').slice(0, 500) };
  }
}

/**
 * One Currencycloud call. Never throws for HTTP errors; returns a result envelope.
 * @param {{method: string, path: string, params?: Record<string, string|string[]>, token?: string, idempotencyKey?: string, secrets?: string[]}} request
 */
export async function ccRequest({ method, path, params = {}, token, idempotencyKey, secrets = [] }) {
  const { ccBaseUrl, ccTimeoutMs } = getConfig();
  const encoded = encodeParams(params);
  const hasBody = method !== 'GET' && method !== 'DELETE';
  const query = !hasBody && encoded.size ? `?${encoded}` : '';
  const headers = { Accept: 'application/json', 'User-Agent': 'currencycloud-console/1.0' };
  if (token) headers['X-Auth-Token'] = token;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (hasBody) headers['Content-Type'] = 'application/x-www-form-urlencoded';

  const at = new Date().toISOString();
  const started = performance.now();
  let result;
  try {
    const response = await fetch(`${ccBaseUrl}${path}${query}`, {
      method,
      headers,
      body: hasBody ? encoded.toString() : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(ccTimeoutMs),
    });
    const text = await response.text();
    result = {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      data: parseBody(text),
      rateLimitRemaining: response.headers.get('x-ratelimit-remaining') ?? response.headers.get('ratelimit-remaining'),
    };
  } catch (error) {
    const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    result = {
      ok: false,
      status: 0,
      data: null,
      error: timeout ? 'timeout' : 'network_error',
      message: timeout
        ? `No response from Currencycloud within ${ccTimeoutMs / 1000}s. The outcome is unknown.`
        : `Could not reach Currencycloud: ${error?.cause?.code || error?.message || 'network error'}`,
    };
  }
  result.durationMs = Math.round(performance.now() - started);
  result.at = at;

  const line = `[cc] ${method} ${path} -> ${result.status || result.error} in ${result.durationMs} ms`;
  console.log(line);
  await journal(
    {
      timestamp_utc: at,
      method,
      path,
      payload: params,
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      elapsed_ms: result.durationMs,
      http_status: result.status || null,
      response: result.data,
      error: result.error || null,
    },
    [token, ...secrets].filter(Boolean),
  );
  return result;
}
