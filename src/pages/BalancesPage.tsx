import { useEffect, useMemo, useRef, useState } from 'react';
import { AccountSelect } from '../components/AccountSelect';
import { AddFundsModal, type DemoFunding } from '../components/AddFundsModal';
import { HouseTransferModal } from '../components/HouseTransfer';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toasts';
import { Badge, Card, EmptyState, Field, Money, Notice, Pager, Spinner, StatusBadge, When } from '../components/ui';
import { availability, findTransactions, localPage, type Availability } from '../lib/cc';
import { useDirectory } from '../lib/directory';
import { useAsync, useInterval, useOnNotifications } from '../lib/hooks';
import { formatAmount, fromUnits, toUnits } from '../lib/money';
import type { Session } from '../lib/types';

type TrackedFunding = DemoFunding & { status: 'submitted' | 'pending' | 'completed' | 'deleted' | string; settledAt?: string | null };

const FUNDINGS_KEY = 'ccx_demo_fundings';
const MAX_TRACKED = 20;

function loadFundings(): TrackedFunding[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(FUNDINGS_KEY) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

const isOpen = (funding: TrackedFunding) => funding.status === 'submitted' || funding.status === 'pending';

type Totals = { currency: string; balance: bigint; pending: bigint; available: bigint; accounts: number };

function totalsOf(rows: Availability[]): Totals[] {
  const byCurrency = new Map<string, Totals>();
  for (const row of rows) {
    const total = byCurrency.get(row.currency) || { currency: row.currency, balance: 0n, pending: 0n, available: 0n, accounts: 0 };
    total.balance += toUnits(row.balance);
    total.pending += row.pending;
    total.available += row.available;
    total.accounts += 1;
    byCurrency.set(row.currency, total);
  }
  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

export function BalancesPage({ tick, session }: { tick: number; session: Session }) {
  const directory = useDirectory();
  const toast = useToast();
  const house = useAsync(() => availability({}, directory.houseId), [tick, directory.houseId]);
  const clients = useAsync(() => availability({ scope: 'clients' }), [tick]);
  const [merchant, setMerchant] = useState('');
  const [currency, setCurrency] = useState('');
  const [hideZero, setHideZero] = useState(true);
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState<{ accountId: string; currency: string } | null>(null);
  const [fundings, setFundings] = useState<TrackedFunding[]>(loadFundings);
  const checking = useRef(false);
  const demo = session.environment.name !== 'Production';
  const openCount = fundings.filter(isOpen).length;

  const reloadBalances = () => {
    void house.reload();
    void clients.reload();
  };

  useEffect(() => {
    sessionStorage.setItem(FUNDINGS_KEY, JSON.stringify(fundings.slice(0, MAX_TRACKED)));
  }, [fundings]);

  // Demo funding is asynchronous: track each top-up's inbound_funds ledger row until it is credited or returned.
  const checkFundings = async () => {
    const open = fundings.filter(isOpen);
    if (checking.current || !open.length) return;
    checking.current = true;
    try {
      const results = await Promise.all(
        open.map(async (funding) => {
          const scope = directory.scopeFor(funding.accountId);
          if (!scope) return null;
          const found = await findTransactions({ ...scope, related_entity_type: 'inbound_funds', related_entity_id: funding.id, per_page: 5 }).catch(() => null);
          const row = found?.rows[0];
          return row && row.status !== funding.status ? { id: funding.id, status: row.status, settledAt: row.completed_at } : null;
        }),
      );
      const changed = results.filter((item): item is NonNullable<typeof item> => Boolean(item));
      if (!changed.length) return;
      setFundings((list) => list.map((funding) => ({ ...funding, ...changed.find((item) => item.id === funding.id) })));
      for (const item of changed.filter((entry) => entry.status === 'completed')) {
        const funding = open.find((entry) => entry.id === item.id)!;
        toast({
          tone: 'success',
          title: 'Funds credited',
          detail: `${funding.reference} · ${formatAmount(funding.amount)} ${funding.currency} · ${directory.accountName(funding.accountId)}`,
        });
      }
      if (changed.some((item) => item.status === 'completed')) reloadBalances();
    } finally {
      checking.current = false;
    }
  };
  useInterval(() => void checkFundings(), 4000, openCount > 0);
  useInterval(reloadBalances, 8000, (clients.data || []).some((row) => row.pending !== 0n));
  useEffect(() => {
    if (openCount) void checkFundings();
  }, [openCount]);

  useOnNotifications(() => {
    reloadBalances();
    void checkFundings();
  });

  const currencies = useMemo(() => [...new Set((clients.data || []).map((row) => row.currency))].sort(), [clients.data]);
  const rows = useMemo(
    () =>
      (clients.data || [])
        .filter((row) => (!merchant || row.accountId === merchant) && (!currency || row.currency === currency) && (!hideZero || toUnits(row.balance) !== 0n || row.pending !== 0n))
        .sort((a, b) => directory.accountName(a.accountId).localeCompare(directory.accountName(b.accountId)) || a.currency.localeCompare(b.currency)),
    [clients.data, merchant, currency, hideZero, directory],
  );
  const totals = totalsOf(rows);
  const current = localPage(rows, page);

  return (
    <div className="stack">
      {demo && (
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={16} /> Add funds (demo)
          </button>
        </div>
      )}
      {fundings.length > 0 && (
        <TrackedFundings
          fundings={fundings}
          accountName={directory.accountName}
          onClear={() => setFundings((list) => list.filter(isOpen))}
        />
      )}
      <Card
        title={`House account · ${directory.house?.account_name || 'House'}`}
        subtitle="Available = balance − pending debits (transfers and payouts not yet settled)."
      >
        {house.error && (
          <Notice tone="danger" title="Could not load house balances" onRetry={() => void house.reload()}>
            {house.error}
          </Notice>
        )}
        {house.loading && !house.data ? (
          <Spinner label="Loading balances…" />
        ) : house.data && !house.data.length ? (
          <EmptyState icon="balances" title="No balances yet" />
        ) : (
          <div className="tiles">
            {house.data?.map((row) => (
              <div key={row.currency} className="tile">
                <div className="tile-head">
                  <span className="ccy-chip">{row.currency}</span>
                  <span className="muted small">
                    Updated <When value={row.updatedAt} />
                  </span>
                </div>
                <div className="tile-amount">
                  <Money amount={row.balance} />
                </div>
                <dl className="tile-lines">
                  <div>
                    <dt>Pending debits</dt>
                    <dd>
                      <Money amount={row.pending ? fromUnits(-row.pending) : '0'} />
                    </dd>
                  </div>
                  <div>
                    <dt>Available</dt>
                    <dd className={row.available < 0n ? 'text-danger' : 'text-strong'}>
                      <Money amount={fromUnits(row.available)} />
                    </dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card
        title="Merchant sub-account balances"
        subtitle="One row per merchant and currency."
        actions={
          <div className="filters">
            <Field label="Merchant">
              <AccountSelect
                value={merchant}
                includeHouse={false}
                allLabel="All merchants"
                onChange={(value) => {
                  setMerchant(value);
                  setPage(1);
                }}
              />
            </Field>
            <Field label="Currency">
              <select
                value={currency}
                onChange={(event) => {
                  setCurrency(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All currencies</option>
                {currencies.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </select>
            </Field>
            <label className="check">
              <input
                type="checkbox"
                checked={hideZero}
                onChange={(event) => {
                  setHideZero(event.target.checked);
                  setPage(1);
                }}
              />
              Hide zero balances
            </label>
          </div>
        }
      >
        {clients.error && (
          <Notice tone="danger" title="Could not load merchant balances" onRetry={() => void clients.reload()}>
            {clients.error}
          </Notice>
        )}
        {totals.length > 0 && (
          <div className="totals" aria-label="Totals for the rows below">
            {totals.map((total) => (
              <div key={total.currency} className="total">
                <span className="ccy-chip">{total.currency}</span>
                <span>
                  <span className="muted small">Balance </span>
                  <Money amount={fromUnits(total.balance)} />
                </span>
                <span>
                  <span className="muted small">Available </span>
                  <Money amount={fromUnits(total.available)} />
                </span>
                <span className="muted small">
                  {total.accounts} {total.accounts === 1 ? 'account' : 'accounts'}
                </span>
              </div>
            ))}
          </div>
        )}
        {clients.loading && !clients.data ? (
          <Spinner label="Loading balances…" />
        ) : !rows.length ? (
          <EmptyState icon="balances" title="No merchant balances match the filters" />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Merchant</th>
                    <th>Your reference</th>
                    <th>Currency</th>
                    <th className="num">Balance</th>
                    <th className="num">Pending debits</th>
                    <th className="num">Available</th>
                    <th>Updated</th>
                    <th className="actions-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {current.rows.map((row) => {
                    const account = directory.accounts.find((item) => item.id === row.accountId);
                    return (
                      <tr key={`${row.accountId}:${row.currency}`}>
                        <td className="cell-title">{directory.accountName(row.accountId)}</td>
                        <td className="mono">{account?.your_reference || account?.short_reference || '—'}</td>
                        <td>
                          <span className="ccy-chip">{row.currency}</span>
                        </td>
                        <td className="num">
                          <Money amount={row.balance} />
                        </td>
                        <td className="num muted">{row.pending ? <Money amount={fromUnits(-row.pending)} /> : '—'}</td>
                        <td className={`num ${row.available < 0n ? 'text-danger' : 'text-strong'}`}>
                          <Money amount={fromUnits(row.available)} />
                        </td>
                        <td>
                          <When value={row.updatedAt} />
                        </td>
                        <td className="actions-col">
                          <button
                            type="button"
                            className="btn btn-small btn-secondary"
                            disabled={row.available <= 0n}
                            title={row.available <= 0n ? 'Nothing available to move' : undefined}
                            aria-label={`Transfer ${row.currency} from ${directory.accountName(row.accountId)} to house`}
                            onClick={() => setMoving({ accountId: row.accountId, currency: row.currency })}
                          >
                            <Icon name="send" size={14} /> To house
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager pagination={current.pagination} onPage={setPage} />
          </>
        )}
      </Card>
      {moving && (
        <HouseTransferModal
          source={{ kind: 'balance', ...moving }}
          onClose={() => setMoving(null)}
          onDone={() => {
            setMoving(null);
            reloadBalances();
          }}
        />
      )}
      {adding && (
        <AddFundsModal
          title="Add funds (demo)"
          subtitle="Demo only: Currencycloud emulates a buyer paying into the merchant's receiving details, which credits its balance."
          submitLabel="Add funds"
          initialAccount={merchant || undefined}
          allowReject={false}
          includeHouse={false}
          onClose={() => setAdding(false)}
          onDone={(funding) => {
            setAdding(false);
            setFundings((list) => [{ ...funding, status: 'submitted' }, ...list].slice(0, MAX_TRACKED));
            toast({
              tone: 'success',
              title: 'Funds sent',
              detail: `${funding.reference} · ${formatAmount(funding.amount)} ${funding.currency} · waiting for Currencycloud to credit it`,
            });
          }}
        />
      )}
    </div>
  );
}

function TrackedFundings({
  fundings,
  accountName,
  onClear,
}: {
  fundings: TrackedFunding[];
  accountName: (id?: string | null) => string;
  onClear: () => void;
}) {
  const held = fundings.some((funding) => funding.status === 'pending');
  const settled = fundings.some((funding) => !isOpen(funding));
  return (
    <Card
      title="Demo top-ups"
      subtitle="Funds added from this tab. Each is an inbound payment: Sent → Pending credit → Credited."
      actions={
        settled && (
          <button type="button" className="btn btn-small btn-secondary" onClick={onClear}>
            Clear settled
          </button>
        )
      }
    >
      {held && (
        <Notice tone="info" title="Held for screening?">
          A top-up that stays in Pending credit is waiting for collections screening. Accept it on <a href="#/inbound">Inbound funds</a>.
        </Notice>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Added</th>
              <th>Reference</th>
              <th>Account</th>
              <th className="num">Amount</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {fundings.map((funding) => (
              <tr key={funding.id}>
                <td>
                  <When value={funding.createdAt} />
                </td>
                <td className="mono">{funding.reference}</td>
                <td>{accountName(funding.accountId)}</td>
                <td className="num">
                  <Money amount={funding.amount} currency={funding.currency} />
                </td>
                <td>
                  {funding.status === 'submitted' ? <Badge tone="info">Sent</Badge> : <StatusBadge kind="inbound" status={funding.status} />}
                  {funding.status === 'completed' && funding.settledAt && (
                    <div className="small muted cell-sub">
                      <When value={funding.settledAt} />
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
