export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function parseTime(value?: string | null): number {
  if (!value) return NaN;
  return Date.parse(value);
}

export function formatDateTime(value?: string | null): string {
  const time = parseTime(value);
  if (Number.isNaN(time)) return value || '—';
  return new Date(time).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function timeAgo(value?: string | null, now = Date.now()): string {
  const time = parseTime(value);
  if (Number.isNaN(time)) return '—';
  const seconds = Math.round((now - time) / 1000);
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} d ago`;
  return formatDateTime(value);
}

export function humanize(text?: string | null): string {
  if (!text) return '—';
  const words = text.replace(/_notification$/, '').replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function maskNumber(value?: string | null): string {
  if (!value) return '—';
  return value.length <= 4 ? value : `•••• ${value.slice(-4)}`;
}

const STATUS: Record<string, Record<string, [string, Tone]>> = {
  inbound: {
    pending: ['Pending credit', 'warning'],
    completed: ['Credited', 'success'],
    deleted: ['Rejected', 'danger'],
  },
  transfer: {
    pending: ['Pending', 'warning'],
    completed: ['Completed', 'success'],
    cancelled: ['Cancelled', 'neutral'],
  },
  payment: {
    new: ['New', 'info'],
    ready_to_send: ['Ready to send', 'warning'],
    awaiting_authorisation: ['Awaiting authorisation', 'warning'],
    authorised: ['Authorised', 'info'],
    submitted: ['Submitted', 'info'],
    released: ['Released', 'success'],
    completed: ['Completed', 'success'],
    failed: ['Failed', 'danger'],
    deleted: ['Cancelled', 'neutral'],
    suspended: ['Suspended', 'danger'],
  },
  account: {
    enabled: ['Enabled', 'success'],
    disabled: ['Disabled', 'neutral'],
    not_enabled: ['Not enabled', 'neutral'],
  },
  tracking: {
    processing: ['In transit', 'info'],
    pending: ['Pending', 'warning'],
    completed: ['Credited to payee', 'success'],
    rejected: ['Rejected', 'danger'],
  },
};

export type StatusKind = keyof typeof STATUS;

export function statusMeta(kind: StatusKind, status?: string | null): { label: string; tone: Tone } {
  const entry = status ? STATUS[kind]?.[status] : undefined;
  return entry ? { label: entry[0], tone: entry[1] } : { label: humanize(status), tone: 'neutral' };
}

export const PAYMENT_CANCELLABLE = ['new', 'ready_to_send', 'awaiting_authorisation', 'authorised'];
export const PAYMENT_SENT = ['released', 'completed', 'submitted'];
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'SGD', 'HKD', 'AED', 'CHF', 'JPY'];
