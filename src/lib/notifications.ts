import { formatAmount } from './money';
import type { Tone } from './format';
import { humanize } from './format';

export type ParsedNotification = {
  type: string;
  title: string;
  detail: string;
  tone: Tone;
  category: 'inbound' | 'transfer' | 'payment' | 'other';
  json: unknown;
};

const TITLES: Record<string, [string, Tone]> = {
  pending_cash_manager_transaction_notification: ['Ledger entry pending', 'warning'],
  cash_manager_transaction_notification: ['Ledger entry completed', 'success'],
  reject_cash_manager_transaction_notification: ['Ledger entry rejected', 'danger'],
  transfer_created_notification: ['Transfer created', 'info'],
  transfer_completed_notification: ['Transfer completed', 'success'],
  transfer_cancelled_notification: ['Transfer cancelled', 'neutral'],
  payment_ready_to_send_notification: ['Payment ready to send', 'warning'],
  payment_awaiting_authorisation_notification: ['Payment awaiting authorisation', 'warning'],
  payment_released_notification: ['Payment released', 'success'],
  payment_failed_notification: ['Payment failed', 'danger'],
  payment_compliance_failed_notification: ['Payment failed compliance', 'danger'],
  payment_deleted_notification: ['Payment cancelled', 'neutral'],
};

const INBOUND: Record<string, [string, Tone]> = {
  pending_cash_manager_transaction_notification: ['Inbound funds pending credit', 'warning'],
  cash_manager_transaction_notification: ['Inbound funds credited', 'success'],
  reject_cash_manager_transaction_notification: ['Inbound funds rejected', 'danger'],
};

type Body = Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

export function parseNotification(message: string): ParsedNotification {
  let json: unknown = null;
  try {
    json = JSON.parse(message);
  } catch {
    return { type: 'unknown', title: 'Notification', detail: message.slice(0, 120), tone: 'neutral', category: 'other', json: message };
  }
  const header = ((json as { header?: Body })?.header || {}) as Body;
  const body = ((json as { body?: Body })?.body || {}) as Body;
  const type = text(header.notification_type) || 'unknown';
  const entityType = text(body.related_entity_type);
  const inbound = entityType === 'inbound_funds' ? INBOUND[type] : undefined;
  const [title, tone] = inbound || TITLES[type] || [humanize(type === 'unknown' ? text(header.message_type) || 'Notification' : type), 'neutral' as Tone];
  const category: ParsedNotification['category'] = inbound
    ? 'inbound'
    : type.startsWith('transfer') || entityType === 'balance_transfer'
      ? 'transfer'
      : type.startsWith('payment') || entityType === 'payment'
        ? 'payment'
        : 'other';
  const parts = [
    body.amount ? `${formatAmount(text(body.amount))} ${text(body.currency)}`.trim() : '',
    text(body.related_entity_short_reference) || text(body.short_reference),
    text(body.unique_request_id) || (text(body.reason).startsWith('cbc_') ? text(body.reason) : ''),
    text(body.status) ? `status ${text(body.status)}` : '',
  ].filter(Boolean);
  return { type, title, detail: parts.join(' · ') || humanize(text(header.message_type)) || '', tone, category, json };
}

export const READ_STATE_KEY = 'ccx.notif.v1';
const READ_ID_LIMIT = 1000;

export type ReadState = { readIds: string[]; readAllAt: string | null; lastOpenedAt: string | null };
export type IndexEntry = { id: string; time: string };

const EMPTY: ReadState = { readIds: [], readAllAt: null, lastOpenedAt: null };

export function loadReadState(storage: Storage = localStorage): ReadState {
  try {
    const value = JSON.parse(storage.getItem(READ_STATE_KEY) || 'null');
    if (!value || typeof value !== 'object') return { ...EMPTY };
    return {
      readIds: Array.isArray(value.readIds) ? value.readIds.filter((id: unknown) => typeof id === 'string').slice(0, READ_ID_LIMIT) : [],
      readAllAt: typeof value.readAllAt === 'string' ? value.readAllAt : null,
      lastOpenedAt: typeof value.lastOpenedAt === 'string' ? value.lastOpenedAt : null,
    };
  } catch {
    return { ...EMPTY };
  }
}

export function saveReadState(state: ReadState, storage: Storage = localStorage) {
  try {
    storage.setItem(READ_STATE_KEY, JSON.stringify(state));
  } catch {
    // Private mode or full storage: read state just won't persist.
  }
}

const after = (time: string, mark: string | null) => !mark || Date.parse(time) > Date.parse(mark);

export function isRead(entry: IndexEntry, state: ReadState): boolean {
  return !after(entry.time, state.readAllAt) || state.readIds.includes(entry.id);
}

export function isNewSince(entry: IndexEntry, mark: string | null): boolean {
  return after(entry.time, mark);
}

export function unreadCount(entries: IndexEntry[], state: ReadState): number {
  return entries.filter((entry) => !isRead(entry, state)).length;
}

export function markRead(state: ReadState, id: string): ReadState {
  return { ...state, readIds: [id, ...state.readIds.filter((other) => other !== id)].slice(0, READ_ID_LIMIT) };
}

export function markAllRead(state: ReadState, entries: IndexEntry[]): ReadState {
  const newest = entries.reduce<string | null>((mark, entry) => (!mark || Date.parse(entry.time) > Date.parse(mark) ? entry.time : mark), state.readAllAt);
  const readAllAt = newest || new Date().toISOString();
  return { ...state, readAllAt, readIds: state.readIds.filter((id) => entries.some((entry) => entry.id === id && after(entry.time, readAllAt))) };
}
