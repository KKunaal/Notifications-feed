import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, fetchNotificationIndex, fetchNotifications, type NotificationIndexEntry, type NotificationPage } from '../lib/api';
import { formatDateTime, timeAgo } from '../lib/format';
import { NOTIFICATIONS_EVENT, useInterval } from '../lib/hooks';
import {
  isNewSince,
  isRead,
  loadReadState,
  markAllRead,
  markRead,
  parseNotification,
  READ_STATE_KEY,
  saveReadState,
  unreadCount,
  type ReadState,
} from '../lib/notifications';
import { Icon, type IconName } from './Icon';
import { JsonView, Spinner } from './ui';

const POLL_MS = 15000;
const PAGE_SIZE = 10;
const CATEGORY_ICON: Record<string, IconName> = { inbound: 'inbound', transfer: 'transfers', payment: 'send', other: 'bell' };
const SIGNATURE: Record<string, string> = {
  valid: 'HMAC verified',
  unverified: 'Signed, not verified',
  unsigned: 'Unsigned',
};

export function NotificationBell() {
  const [index, setIndex] = useState<NotificationIndexEntry[] | null>(null);
  const [indexError, setIndexError] = useState<string | null>(null);
  const [readState, setReadState] = useState<ReadState>(() => loadReadState());
  const [open, setOpen] = useState(false);
  const [newSince, setNewSince] = useState<string | null>(null);
  const known = useRef<Set<string> | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  const poll = useCallback(async () => {
    try {
      const entries = await fetchNotificationIndex();
      if (known.current && entries.some((entry) => !known.current!.has(entry.id))) {
        window.dispatchEvent(new CustomEvent(NOTIFICATIONS_EVENT));
      }
      known.current = new Set(entries.map((entry) => entry.id));
      setIndex(entries);
      setIndexError(null);
    } catch (error) {
      setIndexError(errorText(error));
    }
  }, []);

  useEffect(() => {
    void poll();
    const onFocus = () => void poll();
    const onStorage = (event: StorageEvent) => {
      if (event.key === READ_STATE_KEY) setReadState(loadReadState());
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('storage', onStorage);
    };
  }, [poll]);
  useInterval(() => void poll(), POLL_MS);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const update = useCallback((next: ReadState) => {
    setReadState(next);
    saveReadState(next);
  }, []);

  const toggle = () => {
    if (!open) {
      setNewSince(readState.lastOpenedAt);
      update({ ...readState, lastOpenedAt: new Date().toISOString() });
      void poll();
    }
    setOpen(!open);
  };

  const unread = index ? unreadCount(index, readState) : 0;
  const newCount = index ? index.filter((entry) => isNewSince(entry, open ? newSince : readState.lastOpenedAt)).length : 0;

  return (
    <div className="bell-wrap" ref={wrap}>
      <button
        type="button"
        className={`bell ${open ? 'open' : ''}`}
        aria-label={`Notifications: ${unread} unread`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
        title={indexError ? `Notifications unavailable: ${indexError}` : `${unread} unread · ${newCount} new`}
      >
        <Icon name="bell" size={20} />
        {unread > 0 && <span className="bell-count">{unread > 99 ? '99+' : unread}</span>}
        {indexError && <span className="bell-error" aria-hidden="true" />}
      </button>
      {open && (
        <NotificationPanel
          indexKey={index?.[0]?.id ?? ''}
          total={index?.length ?? 0}
          unread={unread}
          newCount={newCount}
          readState={readState}
          newSince={newSince}
          indexError={indexError}
          onRead={(id) => update(markRead(readState, id))}
          onReadAll={() => index && update(markAllRead(readState, index))}
        />
      )}
    </div>
  );
}

function NotificationPanel({
  indexKey,
  total,
  unread,
  newCount,
  readState,
  newSince,
  indexError,
  onRead,
  onReadAll,
}: {
  indexKey: string;
  total: number;
  unread: number;
  newCount: number;
  readState: ReadState;
  newSince: string | null;
  indexError: string | null;
  onRead: (id: string) => void;
  onReadAll: () => void;
}) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<NotificationPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    fetchNotifications(page, PAGE_SIZE)
      .then((result) => {
        if (!live) return;
        setData(result);
        setError(null);
        if (result.pagination.current_page !== page) setPage(result.pagination.current_page);
      })
      .catch((caught) => live && setError(errorText(caught)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [page, indexKey]);

  const pages = data?.pagination.total_pages ?? 1;

  return (
    <div className="notif-panel" role="dialog" aria-label="Notifications">
      <span className="notif-caret" aria-hidden="true" />
      <header className="notif-head">
        <div>
          <h3>Notifications</h3>
          <p className="muted">
            {unread} unread · {newCount} new · {total} total
          </p>
        </div>
        <button type="button" className="link-btn" onClick={onReadAll} disabled={!unread}>
          Mark all read
        </button>
      </header>
      {(error || indexError) && <div className="notif-error">{error || indexError}</div>}
      <ul className="notif-list">
        {loading && !data && (
          <li className="notif-empty">
            <Spinner label="Loading…" />
          </li>
        )}
        {data && data.notifications.length === 0 && (
          <li className="notif-empty">
            <Icon name="bell" size={26} />
            <span>No notifications yet. Currencycloud posts them to /api/notifications.</span>
          </li>
        )}
        {data?.notifications.map((notification) => {
          const parsed = parseNotification(notification.message);
          const read = isRead(notification, readState);
          const fresh = isNewSince(notification, newSince);
          const isOpen = expanded === notification.id;
          return (
            <li key={notification.id} className={`notif ${read ? 'read' : 'unread'}`}>
              <button
                type="button"
                className="notif-main"
                aria-expanded={isOpen}
                onClick={() => {
                  if (!read) onRead(notification.id);
                  setExpanded(isOpen ? null : notification.id);
                }}
              >
                <span className={`notif-icon tone-${parsed.tone}`}>
                  <Icon name={CATEGORY_ICON[parsed.category]} size={16} />
                </span>
                <span className="notif-text">
                  <span className="notif-title">
                    {parsed.title}
                    {fresh && <span className="pill-new">New</span>}
                  </span>
                  {parsed.detail && <span className="notif-detail">{parsed.detail}</span>}
                  <span className="notif-meta" title={formatDateTime(notification.time)}>
                    {timeAgo(notification.time)}
                    {SIGNATURE[notification.signature] ? ` · ${SIGNATURE[notification.signature]}` : ''}
                  </span>
                </span>
                {!read && <span className="unread-dot" aria-label="Unread" />}
              </button>
              {isOpen && (
                <div className="notif-body">
                  <div className="notif-body-meta">
                    <span className="mono">{parsed.type}</span>
                    <span>{formatDateTime(notification.time)}</span>
                  </div>
                  <JsonView value={parsed.json} maxHeight={240} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <footer className="notif-foot">
        <button type="button" className="btn btn-small btn-secondary" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>
          <Icon name="left" size={14} /> Newer
        </button>
        <span className="muted">
          Page {data?.pagination.current_page ?? page} of {pages}
        </span>
        <button type="button" className="btn btn-small btn-secondary" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>
          Older <Icon name="right" size={14} />
        </button>
      </footer>
    </div>
  );
}
