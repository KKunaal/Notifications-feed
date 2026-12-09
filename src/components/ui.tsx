import { useEffect, useState, type ReactNode } from 'react';
import { formatDateTime, statusMeta, timeAgo, type StatusKind, type Tone } from '../lib/format';
import { formatAmount } from '../lib/money';
import type { Pagination } from '../lib/types';
import { Icon, type IconName } from './Icon';

export function StatusBadge({ kind, status, label }: { kind: StatusKind; status?: string | null; label?: string }) {
  const meta = statusMeta(kind, status);
  return <Badge tone={meta.tone}>{label || meta.label}</Badge>;
}

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`badge badge-${tone}`}>
      <span className="badge-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function Money({ amount, currency, className = '' }: { amount?: string | bigint | null; currency?: string; className?: string }) {
  return (
    <span className={`money ${className}`}>
      {formatAmount(amount)}
      {currency && <span className="ccy"> {currency}</span>}
    </span>
  );
}

export function When({ value }: { value?: string | null }) {
  if (!value) return <span className="muted">—</span>;
  return (
    <time dateTime={value} title={formatDateTime(value)}>
      {timeAgo(value)}
    </time>
  );
}

export function Stamp({ value }: { value?: string | null }) {
  if (!value) return <span className="muted">—</span>;
  return (
    <time dateTime={value} className="stamp">
      {formatDateTime(value)}
    </time>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="spinner-wrap" role="status">
      <span className="spinner" aria-hidden="true" />
      {label && <span>{label}</span>}
    </span>
  );
}

export function Notice({ tone = 'info', title, children, onRetry }: { tone?: Tone; title?: string; children?: ReactNode; onRetry?: () => void }) {
  const icon: IconName = tone === 'danger' || tone === 'warning' ? 'alert' : 'info';
  return (
    <div className={`notice notice-${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <Icon name={icon} />
      <div className="notice-text">
        {title && <strong>{title}</strong>}
        {children && <div>{children}</div>}
      </div>
      {onRetry && (
        <button type="button" className="btn btn-small btn-secondary" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon = 'info', title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      <strong>{title}</strong>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  className = '',
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Field({ label, hint, error, children, wide }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`field ${wide ? 'field-wide' : ''} ${error ? 'field-error' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-msg error">{error}</span> : hint ? <span className="field-msg">{hint}</span> : null}
    </label>
  );
}

export function CopyText({ value, display, mono = true }: { value?: string | null; display?: string; mono?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1200);
    return () => window.clearTimeout(timer);
  }, [copied]);
  if (!value) return <span className="muted">—</span>;
  return (
    <span className={`copy ${mono ? 'mono' : ''}`} title={value}>
      <span className="copy-text">{display ?? value}</span>
      <button
        type="button"
        className="icon-btn tiny"
        aria-label={`Copy ${value}`}
        onClick={(event) => {
          event.stopPropagation();
          void navigator.clipboard?.writeText(value).then(() => setCopied(true));
        }}
      >
        <Icon name={copied ? 'check' : 'copy'} size={13} />
      </button>
    </span>
  );
}

export function Pager({ pagination, onPage, disabled }: { pagination?: Pagination; onPage: (page: number) => void; disabled?: boolean }) {
  if (!pagination) return null;
  const { current_page: page, total_pages: pages, total_entries: total } = pagination;
  return (
    <nav className="pager" aria-label="Pagination">
      <span className="muted">
        {total} {total === 1 ? 'record' : 'records'} · page {page} of {Math.max(pages, 1)}
      </span>
      <div className="pager-buttons">
        <button type="button" className="btn btn-small btn-secondary" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>
          <Icon name="left" size={14} /> Previous
        </button>
        <button type="button" className="btn btn-small btn-secondary" disabled={disabled || page >= pages} onClick={() => onPage(page + 1)}>
          Next <Icon name="right" size={14} />
        </button>
      </div>
    </nav>
  );
}

function highlight(json: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(json))) {
    if (match.index > last) parts.push(json.slice(last, match.index));
    const className = match[1] ? (match[2] ? 'j-key' : 'j-str') : match[3] ? 'j-lit' : 'j-num';
    parts.push(
      <span key={match.index} className={className}>
        {match[1] || match[0]}
      </span>,
    );
    if (match[2]) parts.push(match[2]);
    last = pattern.lastIndex;
  }
  parts.push(json.slice(last));
  return parts;
}

export function JsonView({ value, maxHeight = 360 }: { value: unknown; maxHeight?: number }) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? 'null';
  return (
    <pre className="json" style={{ maxHeight }}>
      {typeof value === 'string' ? text : highlight(text)}
    </pre>
  );
}

export function Kv({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value ?? <span className="muted">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}
