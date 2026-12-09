import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccountSelect } from '../components/AccountSelect';
import { Icon, type IconName } from '../components/Icon';
import { SwiftCell, SwiftModal } from '../components/Swift';
import { Card, EmptyState, Field, Money, Notice, Spinner, Stamp, StatusBadge } from '../components/ui';
import { errorText } from '../lib/api';
import { beneficiaryLabel } from '../lib/payee';
import { allPages, findBeneficiaries, findPayments, findTransactions, findTransfers, NEWEST_FIRST, PER_PAGE, type Params } from '../lib/cc';
import { useDirectory } from '../lib/directory';
import { MergedFeed, type FeedEntry, type FeedPage as SourcePage, type FeedSource } from '../lib/feed';
import type { StatusKind } from '../lib/format';
import { useAsync, useOnNotifications } from '../lib/hooks';
import { isSweepKey, keyCategory } from '../lib/keys';
import type { Page, Payment } from '../lib/types';

export type EventType = 'inbound' | 'transfer' | 'sweep';

export type FeedItem = FeedEntry & {
  type: EventType;
  at: string;
  from?: string;
  to?: string;
  amount: string;
  currency: string;
  kind: StatusKind;
  status: string;
  reference: string;
  requestKey?: string | null;
  payment?: Payment;
};

/** houseId of the signed-in account; inboundScope is the scope for inbound funds, null if it cannot be queried. */
export type FeedContext = { houseId: string; inboundScope: Params | null };

const TYPES: Record<EventType, { label: string; icon: IconName }> = {
  inbound: { label: 'Inbound funds', icon: 'inbound' },
  transfer: { label: 'Fund transfer', icon: 'transfers' },
  sweep: { label: 'Home sweep', icon: 'sweep' },
};
const PAGE_SIZE = 25;

/** The time watermark uses every row, including ones the mapper drops, so merging stays in order. */
export function sourcePage<R extends { created_at: string }>(result: Page<R>, map: (row: R) => FeedItem | null): SourcePage<FeedItem> {
  const times = result.rows.map((row) => Date.parse(row.created_at)).filter((time) => !Number.isNaN(time));
  const pagination = result.pagination;
  return {
    items: result.rows.map(map).filter((item): item is FeedItem => item !== null),
    hasMore: Boolean(pagination) && pagination.next_page !== -1 && pagination.current_page < pagination.total_pages,
    oldestTs: times.length ? Math.min(...times) : null,
  };
}

/** One Currencycloud list per event type; an account filter needs both sides of transfers. */
export function feedSources(type: string, account: string, context: FeedContext): { sources: FeedSource<FeedItem>[]; notes: string[] } {
  const sources: FeedSource<FeedItem>[] = [];
  const notes: string[] = [];
  const page = { ...NEWEST_FIRST, per_page: PER_PAGE };

  if (!type || type === 'inbound') {
    const scope = context.inboundScope;
    if (scope) {
      sources.push({
        id: 'inbound',
        fetchPage: async (number) =>
          sourcePage(await findTransactions({ ...scope, related_entity_type: 'inbound_funds', ...page, page: number }), (row) => ({
            key: `in:${row.id}`,
            ts: Date.parse(row.created_at),
            type: 'inbound',
            at: row.created_at,
            to: row.account_id,
            amount: row.amount,
            currency: row.currency,
            kind: 'inbound',
            status: row.status,
            reference: row.related_entity_short_reference,
          })),
      });
    } else {
      notes.push('Inbound funds are hidden: this merchant has no contact to query on its behalf.');
    }
  }

  if (!type || type === 'transfer') {
    const filters: Params[] = account ? [{ source_account_id: account }, { destination_account_id: account }] : [{}];
    filters.forEach((filter, index) =>
      sources.push({
        id: `transfer-${index}`,
        fetchPage: async (number) =>
          sourcePage(await findTransfers({ ...filter, ...page, page: number }), (row) => ({
            key: `tr:${row.id}`,
            ts: Date.parse(row.created_at),
            type: 'transfer',
            at: row.created_at,
            from: row.source_account_id,
            to: row.destination_account_id,
            amount: row.amount,
            currency: row.currency,
            kind: 'transfer',
            status: row.status,
            reference: row.short_reference,
            requestKey: row.unique_request_id,
          })),
      }),
    );
  }

  if (!type || type === 'sweep') {
    if (!account || account === context.houseId) {
      sources.push({
        id: 'sweep',
        fetchPage: async (number) =>
          sourcePage(await findPayments({ ...page, with_deleted: true, page: number }), (row) =>
            isSweepKey(row.unique_request_id)
              ? {
                  key: `sw:${row.id}`,
                  ts: Date.parse(row.created_at),
                  type: 'sweep',
                  at: row.created_at,
                  from: context.houseId,
                  amount: row.amount,
                  currency: row.currency,
                  kind: 'payment',
                  status: row.status,
                  reference: row.short_reference,
                  requestKey: row.unique_request_id,
                  payment: row,
                }
              : null,
          ),
      });
    } else if (type === 'sweep') {
      notes.push('Home sweeps are paid from the house account, so a merchant filter shows none.');
    }
  }
  return { sources, notes };
}

type View = { items: FeedItem[]; done: boolean; loading: boolean; error: string | null };
const EMPTY: View = { items: [], done: false, loading: true, error: null };

export function FeedPage({ tick }: { tick: number }) {
  const directory = useDirectory();
  const [type, setType] = useState('');
  const [account, setAccount] = useState('');
  const [view, setView] = useState<View>(EMPTY);
  const [swift, setSwift] = useState<Payment | null>(null);
  const feed = useRef<MergedFeed<FeedItem> | null>(null);
  const sequence = useRef(0);
  const shown = useRef(0);
  shown.current = view.items.length;

  const payees = useAsync(() => allPages((page) => findBeneficiaries({ page, per_page: PER_PAGE })), [tick]);
  const payeeName = (id?: string) => {
    const payee = payees.data?.find((row) => row.id === id);
    return payee && beneficiaryLabel(payee);
  };

  const waiting = Boolean(account) && directory.loading;
  const inboundScope: Params | null = account ? directory.scopeFor(account) : { scope: 'all' };
  const scopeKey = JSON.stringify(inboundScope);
  const built = useMemo(
    () => (waiting ? null : feedSources(type, account, { houseId: directory.houseId, inboundScope })),
    // scopeKey stands in for inboundScope, which is a new object on every render.
    [type, account, waiting, directory.houseId, scopeKey],
  );
  const builtRef = useRef(built);
  builtRef.current = built;

  /** fresh rebuilds the feed; keep reloads at least that many rows so a refresh doesn't collapse the list. */
  const load = useCallback(async (fresh: boolean, keep = 0) => {
    const current = builtRef.current;
    if (!current) return;
    if (fresh || !feed.current) {
      sequence.current += 1;
      feed.current = new MergedFeed(current.sources, PAGE_SIZE);
    }
    const id = sequence.current;
    const merged = feed.current;
    setView((previous) => ({ ...previous, loading: true, error: null }));
    try {
      let rounds = 0;
      do await merged.loadMore();
      while (merged.items.length < keep && !merged.done && ++rounds < 10);
      if (id === sequence.current) setView({ items: merged.items, done: merged.done, loading: false, error: null });
    } catch (caught) {
      if (id === sequence.current) setView((previous) => ({ ...previous, loading: false, error: errorText(caught) }));
    }
  }, []);

  const lastBuilt = useRef<typeof built>(null);
  useEffect(() => {
    const keep = lastBuilt.current === built ? shown.current : 0;
    lastBuilt.current = built;
    void load(true, keep);
  }, [built, tick, load]);
  useOnNotifications(() => void load(true, shown.current));

  const changeFilter = (apply: () => void) => {
    apply();
    setView(EMPTY);
  };

  const counts = view.items.reduce<Record<EventType, number>>(
    (totals, item) => ({ ...totals, [item.type]: totals[item.type] + 1 }),
    { inbound: 0, transfer: 0, sweep: 0 },
  );

  const accounts = (item: FeedItem) => {
    if (item.type === 'inbound') return <>Payer → {directory.accountName(item.to)}</>;
    if (item.type === 'sweep') return <>{directory.accountName(item.from)} → {payeeName(item.payment?.beneficiary_id) || 'Home payee'}</>;
    return (
      <>
        {directory.accountName(item.from)} → {directory.accountName(item.to)}
      </>
    );
  };

  return (
    <div className="stack">
      <Card
        title="Activity"
        subtitle="Fund transfers, inbound funds and home sweeps merged into one timeline, newest first."
        actions={
          <div className="filters">
            <Field label="Account">
              <AccountSelect value={account} onChange={(value) => changeFilter(() => setAccount(value))} allLabel="All accounts" />
            </Field>
            <Field label="Type">
              <select value={type} onChange={(event) => changeFilter(() => setType(event.target.value))}>
                <option value="">All types</option>
                <option value="inbound">Inbound funds</option>
                <option value="transfer">Fund transfers</option>
                <option value="sweep">Home sweeps</option>
              </select>
            </Field>
          </div>
        }
      >
        {built?.notes.map((note) => (
          <Notice key={note} tone="info">
            {note}
          </Notice>
        ))}
        {view.error && (
          <Notice tone="danger" title="Could not load activity" onRetry={() => void load(view.items.length === 0)}>
            {view.error}
          </Notice>
        )}
        {view.items.length > 0 && (
          <div className="chips">
            <span className="chip">{view.items.length} shown</span>
            {(Object.keys(TYPES) as EventType[])
              .filter((key) => counts[key])
              .map((key) => (
                <span key={key} className="chip">
                  <Icon name={TYPES[key].icon} size={13} /> {counts[key]} {TYPES[key].label.toLowerCase()}
                </span>
              ))}
            {view.loading && <Spinner label="Updating…" />}
          </div>
        )}
        {waiting || (view.loading && !view.items.length) ? (
          <Spinner label="Loading activity…" />
        ) : !view.items.length ? (
          !view.error && <EmptyState icon="feed" title="No activity for these filters" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Type</th>
                  <th>Accounts</th>
                  <th className="num">Amount</th>
                  <th>Status</th>
                  <th>Reference</th>
                  <th>SWIFT</th>
                </tr>
              </thead>
              <tbody>
                {view.items.map((item) => (
                  <tr key={item.key}>
                    <td>
                      <Stamp value={item.at} />
                    </td>
                    <td>
                      <span className={`type-tag type-${item.type}`}>
                        <Icon name={TYPES[item.type].icon} size={14} /> {TYPES[item.type].label}
                      </span>
                    </td>
                    <td>{accounts(item)}</td>
                    <td className="num">
                      <Money amount={item.amount} currency={item.currency} />
                    </td>
                    <td>
                      <StatusBadge kind={item.kind} status={item.status} />
                    </td>
                    <td>
                      <span className="mono">{item.reference}</span>
                      {item.requestKey && (
                        <div className="muted small mono" title={item.requestKey}>
                          {keyCategory(item.requestKey) || 'Key'} · {item.requestKey}
                        </div>
                      )}
                    </td>
                    <td>
                      {item.payment ? (
                        <SwiftCell payment={item.payment} onOpen={() => setSwift(item.payment ?? null)} />
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {view.items.length > 0 && (
          <div className="load-more">
            <span className="muted small">{view.done ? 'End of activity' : 'Older activity is available'}</span>
            {!view.done && (
              <button type="button" className="btn btn-small btn-secondary" onClick={() => void load(false)} disabled={view.loading}>
                {view.loading ? 'Loading…' : 'Load more'}
              </button>
            )}
          </div>
        )}
      </Card>
      {swift && <SwiftModal payment={swift} payee={payeeName(swift.beneficiary_id)} onClose={() => setSwift(null)} />}
    </div>
  );
}
