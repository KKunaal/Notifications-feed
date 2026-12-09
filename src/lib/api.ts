import type { Session, SignedOut } from './types';

const APP_HEADERS = { 'Content-Type': 'application/json', 'x-ccx': '1' };

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A Currencycloud call that was answered with an error, or whose outcome is unknown. */
export class CcError extends Error {
  status: number;
  code?: string;
  codes: string[];
  data: unknown;
  /** No answer or a 5xx: the request may still have been applied. */
  uncertain: boolean;
  constructor(message: string, status: number, data: unknown) {
    super(message);
    this.status = status;
    this.data = data;
    this.codes = errorCodes(data);
    this.code = (data as { error_code?: string } | null)?.error_code;
    this.uncertain = status === 0 || status >= 500;
  }
  has(code: string) {
    return this.code === code || this.codes.includes(code);
  }
}

type ErrorItem = { code?: string; message?: string } | string;

function errorItems(data: unknown): [string, ErrorItem][] {
  const messages = (data as { error_messages?: Record<string, ErrorItem | ErrorItem[]> } | null)?.error_messages;
  if (!messages || typeof messages !== 'object') return [];
  return Object.entries(messages).flatMap(([field, value]) =>
    (Array.isArray(value) ? value : [value]).map((item) => [field, item] as [string, ErrorItem]),
  );
}

export function errorCodes(data: unknown): string[] {
  return errorItems(data)
    .map(([, item]) => (typeof item === 'string' ? item : item?.code || ''))
    .filter(Boolean);
}

export function describeCcError(data: unknown, fallback = 'Currencycloud rejected the request.'): string {
  if (!data || typeof data !== 'object') return fallback;
  const raw = (data as { raw?: string }).raw;
  if (raw) return `${fallback} ${raw.slice(0, 160)}`;
  const lines = errorItems(data).map(([field, item]) => {
    const text = typeof item === 'string' ? item : item?.message || item?.code || '';
    return field === 'base' ? text : `${field.replace(/_/g, ' ')}: ${text}`;
  });
  return lines.filter(Boolean).join(' · ') || (data as { error_code?: string }).error_code || fallback;
}

export type LogEntry = {
  id: number;
  at: string;
  method: string;
  path: string;
  params: Record<string, unknown>;
  status: number;
  durationMs: number;
  ok: boolean;
  response: unknown;
  error?: string;
};

const LOG_LIMIT = 300;
let logEntries: LogEntry[] = [];
let logSeq = 0;
const logListeners = new Set<() => void>();

export const apiLog = {
  subscribe(listener: () => void) {
    logListeners.add(listener);
    return () => logListeners.delete(listener);
  },
  snapshot: () => logEntries,
  clear() {
    logEntries = [];
    logListeners.forEach((listener) => listener());
  },
  add(entry: Omit<LogEntry, 'id'>) {
    logEntries = [{ ...entry, id: ++logSeq }, ...logEntries].slice(0, LOG_LIMIT);
    logListeners.forEach((listener) => listener());
  },
};

export const SESSION_EXPIRED_EVENT = 'ccx:session-expired';

async function readJson(response: Response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { message: text.slice(0, 200) };
  }
}

type Params = Record<string, string | number | boolean | string[] | undefined | null>;

type Envelope = { ok: boolean; status: number; durationMs: number; at: string; data: unknown; error?: string; message?: string };

export async function ccCall<T>(method: string, path: string, params: Params = {}, options: { idempotencyKey?: string } = {}): Promise<T> {
  const clean: Params = {};
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') clean[key] = value;
  const started = performance.now();
  let response: Response;
  try {
    response = await fetch('/api/cc', {
      method: 'POST',
      headers: APP_HEADERS,
      credentials: 'same-origin',
      body: JSON.stringify({ method, path, params: clean, idempotencyKey: options.idempotencyKey }),
    });
  } catch {
    apiLog.add({ at: new Date().toISOString(), method, path, params: clean, status: 0, durationMs: Math.round(performance.now() - started), ok: false, response: null, error: 'Console server unreachable' });
    throw new CcError('The console server could not be reached. The outcome is unknown.', 0, null);
  }
  const body = await readJson(response);
  if (response.status === 401) {
    window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT, { detail: body.message }));
    throw new ApiError(401, body.message || 'Session ended. Sign in again.', body.error);
  }
  if (response.status !== 200) {
    apiLog.add({ at: new Date().toISOString(), method, path, params: clean, status: response.status, durationMs: Math.round(performance.now() - started), ok: false, response: body, error: body.message });
    throw new ApiError(response.status, body.message || `Console error ${response.status}`, body.error);
  }
  const envelope = body as Envelope;
  apiLog.add({
    at: envelope.at,
    method,
    path,
    params: clean,
    status: envelope.status,
    durationMs: envelope.durationMs,
    ok: envelope.ok,
    response: envelope.data,
    error: envelope.message,
  });
  if (!envelope.ok) {
    const message = envelope.status === 0 ? envelope.message || 'No answer from Currencycloud.' : describeCcError(envelope.data);
    throw new CcError(message, envelope.status, envelope.data);
  }
  return envelope.data as T;
}

export async function getSession(): Promise<Session | SignedOut> {
  const response = await fetch('/api/session', { credentials: 'same-origin' });
  if (!response.ok) throw new ApiError(response.status, (await readJson(response)).message || 'Could not reach the console server.');
  return response.json();
}

export async function signIn(loginId: string, apiKey: string): Promise<Session> {
  const response = await fetch('/api/session', {
    method: 'POST',
    headers: APP_HEADERS,
    credentials: 'same-origin',
    body: JSON.stringify({ loginId, apiKey }),
  });
  const body = await readJson(response);
  if (!response.ok) throw new ApiError(response.status, body.message || 'Sign in failed.', body.error);
  return body as Session;
}

export async function signOut(): Promise<void> {
  await fetch('/api/session', { method: 'DELETE', headers: APP_HEADERS, credentials: 'same-origin' }).catch(() => undefined);
}

export type NotificationIndexEntry = { id: string; time: string };
export type StoredNotification = { id: string; time: string; message: string; signature: string };
export type NotificationPage = {
  notifications: StoredNotification[];
  pagination: { total_entries: number; total_pages: number; current_page: number; per_page: number };
};

export async function fetchNotificationIndex(): Promise<NotificationIndexEntry[]> {
  const response = await fetch('/api/notifications?view=index', { cache: 'no-store' });
  const body = await readJson(response);
  if (!response.ok) throw new ApiError(response.status, body.message || 'Notifications unavailable.', body.error);
  return body.entries;
}

export async function fetchNotifications(page: number, perPage = 10): Promise<NotificationPage> {
  const response = await fetch(`/api/notifications?page=${page}&per_page=${perPage}`, { cache: 'no-store' });
  const body = await readJson(response);
  if (!response.ok) throw new ApiError(response.status, body.message || 'Notifications unavailable.', body.error);
  return body;
}

export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
