import { Fragment, useState } from 'react';
import { AccountSelect } from '../components/AccountSelect';
import { AddFundsModal } from '../components/AddFundsModal';
import { HouseTransferModal } from '../components/HouseTransfer';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toasts';
import { Card, CopyText, EmptyState, Field, Kv, Money, Notice, Pager, Spinner, Stamp, StatusBadge } from '../components/ui';
import { CcError, errorText } from '../lib/api';
import { allPages, completeScreening, findTransactions, findTransfers, getFundingTransaction, isTransferFor, NEWEST_FIRST, PER_PAGE } from '../lib/cc';
import { useDirectory } from '../lib/directory';
import { CURRENCIES, formatDateTime, humanize, statusMeta } from '../lib/format';
import { useAsync, useInterval, useOnNotifications } from '../lib/hooks';
import { fundTransferKey } from '../lib/keys';
import { formatAmount } from '../lib/money';
import type { Session, Transaction, Transfer } from '../lib/types';

const REJECT_REASONS = [
  'sanctioned_match',
  'unsupported_currency',
  'insufficient_transaction_information',
  'suspected_fraud',
  'internal_watchlist_match',
  'suspected_money_laundering_activity',
];

const SCREENING_OFF =
  'Collections screening is not enabled for this Currencycloud account, so inbound funds are credited without a hold. On demo this is expected.';

export function InboundPage({ tick, session }: { tick: number; session: Session }) {
  const directory = useDirectory();
  const toast = useToast();
  const [account, setAccount] = useState('');
  const [status, setStatus] = useState('');
  const [currency, setCurrency] = useState('');
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [screening, setScreening] = useState<{ row: Transaction; accept: boolean } | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [moving, setMoving] = useState<Transaction | null>(null);
  const [screeningOff, setScreeningOff] = useState(false);

  const waiting = Boolean(account) && directory.loading;
  const scope = !account ? { scope: 'all' } : directory.scopeFor(account);
  const state = useAsync(async () => {
    if (waiting) return null;
    if (!scope) throw new Error('This merchant has no contact, so Currencycloud cannot be asked on its behalf. Create a contact for it first.');
    return findTransactions({ ...scope, related_entity_type: 'inbound_funds', status, currency, ...NEWEST_FIRST, page, per_page: PER_PAGE });
  }, [account, status, currency, page, tick, version, waiting, JSON.stringify(scope)]);
  const rows = state.data?.rows || [];
  const movable = rows.filter((row) => row.status === 'completed' && !directory.isHouse(row.account_id));
  const links = useAsync(
    () => houseTransfersFor(movable, directory.houseId),
    [state.data, directory.houseId, version],
  );
  const linked = (row: Transaction) => links.data?.get(row.id);
  const pending = rows.some((row) => row.status === 'pending');
  const houseTransferPending = [...(links.data?.values() || [])].some((transfer) => transfer.status === 'pending');
  useInterval(() => void state.reload(), 6000, pending);
  useInterval(() => void links.reload(), 6000, houseTransferPending);
  useOnNotifications(() => {
    void state.reload();
    void links.reload();
  });

  const reset = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setPage(1);
  };

  return (
    <div className="stack">
      {screeningOff && (
        <Notice tone="info" title="Screening is not available">
          {SCREENING_OFF}
        </Notice>
      )}
      <Card
        title="Inbound funds"
        subtitle="Collections received into the house and merchant accounts. Pending credit = held for screening; Credited = available in the balance."
        actions={
          <>
            <div className="filters">
              <Field label="Account">
                <AccountSelect value={account} onChange={reset(setAccount)} allLabel="All accounts" />
              </Field>
              <Field label="Status">
                <select value={status} onChange={(event) => reset(setStatus)(event.target.value)}>
                  <option value="">Any status</option>
                  <option value="pending">Pending credit</option>
                  <option value="completed">Credited</option>
                  <option value="deleted">Rejected</option>
                </select>
              </Field>
              <Field label="Currency">
                <select value={currency} onChange={(event) => reset(setCurrency)(event.target.value)}>
                  <option value="">Any currency</option>
                  {CURRENCIES.map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </select>
              </Field>
            </div>
            {session.environment.name !== 'Production' && (
              <button type="button" className="btn btn-secondary" onClick={() => setSimulating(true)}>
                <Icon name="plus" size={16} /> Simulate inbound (demo)
              </button>
            )}
          </>
        }
      >
        {state.error && (
          <Notice tone="danger" title="Could not load inbound funds" onRetry={() => void state.reload()}>
            {state.error}
          </Notice>
        )}
        {(state.loading && !state.data) || waiting ? (
          <Spinner label="Loading inbound funds…" />
        ) : !rows.length ? (
          !state.error && <EmptyState icon="inbound" title="No inbound funds match the filters" />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th aria-label="Details" />
                    <th>Received</th>
                    <th>Reference</th>
                    <th>Account</th>
                    <th className="num">Amount</th>
                    <th>Status</th>
                    <th>Credited at</th>
                    <th className="actions-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const open = expanded === row.id;
                    return (
                      <Fragment key={row.id}>
                        <tr className={open ? 'row-open' : undefined}>
                          <td className="toggle-col">
                            <button
                              type="button"
                              className={`icon-btn tiny chevron ${open ? 'open' : ''}`}
                              aria-expanded={open}
                              aria-label={open ? 'Hide sender details' : 'Show sender details'}
                              onClick={() => setExpanded(open ? null : row.id)}
                            >
                              <Icon name="right" size={14} />
                            </button>
                          </td>
                          <td>
                            <Stamp value={row.created_at} />
                          </td>
                          <td className="mono">{row.related_entity_short_reference}</td>
                          <td>{directory.accountName(row.account_id)}</td>
                          <td className="num">
                            <Money amount={row.amount} currency={row.currency} />
                          </td>
                          <td>
                            <StatusBadge kind="inbound" status={row.status} />
                          </td>
                          <td>{row.status === 'completed' ? <Stamp value={row.completed_at} /> : <span className="muted">—</span>}</td>
                          <td className="actions-col">
                            {row.status === 'completed' && !directory.isHouse(row.account_id) ? (
                              <HouseTransferCell
                                transfer={linked(row)}
                                loading={links.loading && !links.data}
                                onMove={() => setMoving(row)}
                                reference={row.related_entity_short_reference}
                              />
                            ) : row.status === 'pending' ? (
                              <span className="row-actions">
                                <button type="button" className="btn btn-small btn-success" onClick={() => setScreening({ row, accept: true })}>
                                  <Icon name="check" size={14} /> Accept
                                </button>
                                <button type="button" className="btn btn-small btn-danger" onClick={() => setScreening({ row, accept: false })}>
                                  <Icon name="x" size={14} /> Reject
                                </button>
                              </span>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                        </tr>
                        {open && (
                          <tr className="row-detail">
                            <td colSpan={8}>
                              <SenderDetails row={row} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager pagination={state.data?.pagination} onPage={setPage} disabled={state.loading} />
          </>
        )}
      </Card>
      {screening && (
        <ScreeningModal
          row={screening.row}
          accept={screening.accept}
          onClose={() => setScreening(null)}
          onBlocked={() => setScreeningOff(true)}
          onDone={() => {
            setScreening(null);
            setVersion((n) => n + 1);
            window.setTimeout(() => setVersion((n) => n + 1), 1500);
          }}
        />
      )}
      {moving && (
        <HouseTransferModal
          source={{
            kind: 'fund',
            accountId: moving.account_id,
            currency: moving.currency,
            amount: moving.amount,
            reference: moving.related_entity_short_reference,
          }}
          onClose={() => setMoving(null)}
          onDone={() => {
            setMoving(null);
            setVersion((n) => n + 1);
          }}
        />
      )}
      {simulating && (
        <AddFundsModal
          title="Simulate inbound funds"
          subtitle="Demo only: Currencycloud pretends a payer sent money to the account's receiving details."
          submitLabel="Send test funds"
          onClose={() => setSimulating(false)}
          onDone={(funding) => {
            setSimulating(false);
            toast({
              tone: 'success',
              title: 'Inbound funds simulated',
              detail: `${funding.reference} · ${formatAmount(funding.amount)} ${funding.currency} · ${humanize(funding.state)}`,
            });
            setVersion((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}

/** Merchant → house transfers made for these credited funds, keyed by the fund's ledger transaction id. */
async function houseTransfersFor(funds: Transaction[], houseId?: string | null): Promise<Map<string, Transfer>> {
  const linked = new Map<string, Transfer>();
  if (!funds.length || !houseId) return linked;
  const since = funds.reduce((earliest, fund) => (fund.created_at < earliest ? fund.created_at : earliest), funds[0].created_at);
  const transfers = await allPages(
    (page) => findTransfers({ destination_account_id: houseId, created_at_from: since, ...NEWEST_FIRST, page, per_page: PER_PAGE }),
    10,
  );
  for (const fund of funds) {
    const key = fundTransferKey(fund.related_entity_short_reference);
    const matches = transfers.filter((transfer) => isTransferFor(transfer, key));
    const best = matches.find((transfer) => transfer.status !== 'cancelled') || matches[0];
    if (best) linked.set(fund.id, best);
  }
  return linked;
}

function HouseTransferCell({
  transfer,
  loading,
  reference,
  onMove,
}: {
  transfer?: Transfer;
  loading: boolean;
  reference: string;
  onMove: () => void;
}) {
  if (loading) return <span className="muted small">Checking…</span>;
  if (transfer && transfer.status !== 'cancelled') {
    return (
      <div>
        <StatusBadge kind="transfer" status={transfer.status} label={`To house · ${statusMeta('transfer', transfer.status).label}`} />
        <div className="small muted cell-sub mono">{transfer.short_reference}</div>
      </div>
    );
  }
  return (
    <button type="button" className="btn btn-small btn-secondary" aria-label={`Transfer ${reference} to house`} onClick={onMove}>
      <Icon name="send" size={14} /> Transfer to house
    </button>
  );
}

function SenderDetails({ row }: { row: Transaction }) {
  const directory = useDirectory();
  const onBehalfOf = directory.isHouse(row.account_id) ? undefined : directory.contactFor(row.account_id)?.id;
  const state = useAsync(() => getFundingTransaction(row.related_entity_id, onBehalfOf), [row.related_entity_id, onBehalfOf]);
  const sender = state.data?.sender;
  return (
    <div className="detail-panel">
      <div className="detail-grid">
        <div>
          <h3 className="section-title">Collection</h3>
          <Kv
            items={[
              ['Collection ID (related_entity_id)', <CopyText value={row.related_entity_id} />],
              ['Ledger transaction ID', <CopyText value={row.id} />],
              ['Reason', row.reason || null],
              ['Updated', formatDateTime(row.updated_at)],
            ]}
          />
        </div>
        <div>
          <h3 className="section-title">Sender</h3>
          {state.loading && !state.data ? (
            <Spinner label="Loading sender…" />
          ) : state.error ? (
            <Notice tone="warning" title="Sender details unavailable" onRetry={() => void state.reload()}>
              {state.error}
            </Notice>
          ) : (
            <Kv
              items={[
                ['Name', sender?.sender_name],
                ['Account', sender?.sender_account_number || sender?.sender_iban],
                ['Routing / BIC', sender?.sender_routing_code || sender?.sender_bic],
                ['Country', sender?.sender_country],
                ['Address', sender?.sender_address],
                ['Rail', state.data?.rail],
                ['Sender reference', state.data?.additional_information],
                ['Received into', [state.data?.receiving_account_number || state.data?.receiving_account_iban, state.data?.receiving_account_routing_code].filter(Boolean).join(' · ') || null],
                ['Value date', state.data?.value_date ? formatDateTime(state.data.value_date) : null],
              ]}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function ScreeningModal({
  row,
  accept,
  onClose,
  onBlocked,
  onDone,
}: {
  row: Transaction;
  accept: boolean;
  onClose: () => void;
  onBlocked: () => void;
  onDone: () => void;
}) {
  const directory = useDirectory();
  const toast = useToast();
  const [reason, setReason] = useState(accept ? 'accepted' : REJECT_REASONS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; blocked: boolean } | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await completeScreening(row.related_entity_id, accept, reason);
      toast({
        tone: 'success',
        title: accept ? 'Accepted' : 'Rejected',
        detail: accept ? 'Currencycloud will credit the funds shortly.' : 'Currencycloud will return the funds to the sender.',
      });
      onDone();
    } catch (caught) {
      const blocked = caught instanceof CcError && caught.has('permission_denied');
      if (blocked) onBlocked();
      setError({ message: blocked ? SCREENING_OFF : errorText(caught), blocked });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={accept ? 'Accept inbound funds?' : 'Reject inbound funds?'}
      subtitle={`${row.related_entity_short_reference} · ${directory.accountName(row.account_id)}`}
      onClose={busy ? () => undefined : onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            {error?.blocked ? 'Close' : 'Back'}
          </button>
          {!error?.blocked && (
            <button type="button" className={`btn ${accept ? 'btn-success' : 'btn-danger'}`} onClick={submit} disabled={busy}>
              {busy ? 'Sending…' : accept ? 'Accept and credit' : 'Reject and return'}
            </button>
          )}
        </>
      }
    >
      <div className="confirm-amount">
        <Money amount={row.amount} currency={row.currency} />
      </div>
      {accept ? (
        <p>The funds are released from the screening hold and credited to {directory.accountName(row.account_id)}.</p>
      ) : (
        <Field label="Rejection reason">
          <select value={reason} onChange={(event) => setReason(event.target.value)}>
            {REJECT_REASONS.map((code) => (
              <option key={code} value={code}>
                {humanize(code)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {error && (
        <Notice tone={error.blocked ? 'info' : 'danger'} title={error.blocked ? 'Screening is not available' : 'Not sent'}>
          {error.message}
        </Notice>
      )}
    </Modal>
  );
}
