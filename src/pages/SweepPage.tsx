import { useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { SwiftCell, SwiftModal } from '../components/Swift';
import { useToast } from '../components/Toasts';
import { Badge, Card, CopyText, EmptyState, Kv, Money, Notice, Spinner, Stamp, StatusBadge, When } from '../components/ui';
import { CcError, errorText } from '../lib/api';
import {
  allPages,
  availability,
  createBeneficiary,
  createOnce,
  createPayment,
  deletePayment,
  findBeneficiaries,
  findPaymentByKey,
  findPayments,
  NEWEST_FIRST,
  PER_PAGE,
  setDefaultBeneficiary,
  type Availability,
} from '../lib/cc';
import { useDirectory } from '../lib/directory';
import { humanize, maskNumber, PAYMENT_CANCELLABLE, statusMeta } from '../lib/format';
import { useAsync, useInterval, useOnNotifications } from '../lib/hooks';
import { isSweepKey, sweepKey } from '../lib/keys';
import { formatAmount, fromUnits } from '../lib/money';
import { beneficiaryLabel, cloneParams, HOME_COUNTRY, payeeAccount, payeeName as homePayeeName, recordFor, resolveHomePayee, type HomePayee } from '../lib/payee';
import type { Beneficiary, Payment } from '../lib/types';

const IN_FLIGHT = ['new', 'ready_to_send', 'awaiting_authorisation', 'authorised', 'submitted'];

async function loadSweeps(pages: number) {
  const rows: Payment[] = [];
  let hasMore = false;
  let scanned = 0;
  for (let page = 1; page <= pages; page++) {
    const result = await findPayments({ ...NEWEST_FIRST, with_deleted: true, page, per_page: PER_PAGE });
    scanned += result.rows.length;
    rows.push(...result.rows.filter((row) => isSweepKey(row.unique_request_id)));
    hasMore = Boolean(result.pagination) && result.pagination.next_page !== -1 && page < result.pagination.total_pages;
    if (!hasMore) break;
  }
  return { rows, hasMore, scanned };
}

type Draft = { line: Availability; payee: HomePayee; amount: string; key: string };

export function SweepPage({ tick }: { tick: number }) {
  const directory = useDirectory();
  const toast = useToast();
  const [version, setVersion] = useState(0);
  const [pages, setPages] = useState(1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [swift, setSwift] = useState<Payment | null>(null);
  const [cancelling, setCancelling] = useState<Payment | null>(null);
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);

  const house = useAsync(() => availability({}, directory.houseId), [tick, version, directory.houseId]);
  const payees = useAsync(() => allPages((page) => findBeneficiaries({ page, per_page: PER_PAGE })), [tick, version]);
  const history = useAsync(() => loadSweeps(pages), [pages, tick, version]);
  const sweeps = useMemo(() => history.data?.rows || [], [history.data]);
  const payeeName = (id: string) => {
    const payee = payees.data?.find((row) => row.id === id);
    return payee && beneficiaryLabel(payee);
  };
  const home = useMemo(() => resolveHomePayee(payees.data || []), [payees.data]);
  const loading = (house.loading && !house.data) || (payees.loading && !payees.data);

  const inFlight = sweeps.some((row) => IN_FLIGHT.includes(row.status));
  useInterval(() => {
    void history.reload();
    void house.reload();
  }, 10000, inFlight);
  useOnNotifications(() => {
    void history.reload();
    void house.reload();
  });

  // Defaults are per currency in Currencycloud, so every currency record of the chosen account is marked.
  const makeHome = async (account: string) => {
    const option = home.options.find((candidate) => candidate.account === account);
    if (!option) return;
    setBusy(true);
    try {
      for (const record of option.records) await setDefaultBeneficiary(record.id);
      toast({ tone: 'success', title: 'Home payee set', detail: `Every home sweep now goes to ${homePayeeName(option)}.` });
      setChoice('');
      setVersion((n) => n + 1);
    } catch (caught) {
      toast({ tone: 'danger', title: 'Could not set the default payee', detail: errorText(caught) });
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!cancelling) return;
    setBusy(true);
    try {
      await deletePayment(cancelling.id);
      toast({ tone: 'success', title: 'Home sweep cancelled', detail: cancelling.short_reference });
      setCancelling(null);
      setVersion((n) => n + 1);
    } catch (caught) {
      toast({ tone: 'danger', title: 'Could not cancel the sweep', detail: errorText(caught) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <Card
        title="Sweepable balances"
        subtitle="House balances that can go home to the India settlement account. Sweepable = balance − pending debits."
      >
        {(house.error || payees.error) && (
          <Notice tone="danger" title="Could not load balances or payees" onRetry={() => setVersion((n) => n + 1)}>
            {house.error || payees.error}
          </Notice>
        )}
        {loading ? (
          <Spinner label="Loading balances and payees…" />
        ) : (
          !payees.error && <HomePayeeBanner home={home} choice={choice} busy={busy} onChoose={setChoice} onConfirm={() => void makeHome(choice)} />
        )}
        {loading ? null : !house.data?.length ? (
          <EmptyState icon="sweep" title="The house account has no balances" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Currency</th>
                  <th className="num">Balance</th>
                  <th className="num">Pending debits</th>
                  <th className="num">Sweepable</th>
                  <th>Payee record</th>
                  <th>Last sweep</th>
                  <th className="actions-col">Action</th>
                </tr>
              </thead>
              <tbody>
                {house.data.map((line) => {
                  const payee = home.payee;
                  const record = payee && recordFor(payee, line.currency);
                  const last = sweeps.find((row) => row.currency === line.currency);
                  const sweepable = line.available > 0n;
                  const blocked = !sweepable ? 'Nothing to sweep' : !payee ? 'Choose the home payee first' : null;
                  return (
                    <tr key={line.currency}>
                      <td>
                        <span className="ccy-chip">{line.currency}</span>
                      </td>
                      <td className="num">
                        <Money amount={line.balance} />
                      </td>
                      <td className="num muted">{line.pending ? <Money amount={fromUnits(-line.pending)} /> : '—'}</td>
                      <td className={`num ${sweepable ? 'text-strong' : 'muted'}`}>
                        <Money amount={fromUnits(line.available > 0n ? line.available : 0n)} />
                      </td>
                      <td>
                        {!payee ? (
                          <span className="muted">—</span>
                        ) : record ? (
                          <div>
                            <Badge tone="success">{line.currency} ready</Badge>
                            <div className="muted small">{beneficiaryLabel(record)} · {record.currency}</div>
                          </div>
                        ) : (
                          <div>
                            <Badge tone="info">Added on first sweep</Badge>
                            <div className="muted small">Same account, registered in {line.currency}</div>
                          </div>
                        )}
                      </td>
                      <td>
                        {last ? (
                          <div>
                            <StatusBadge kind="payment" status={last.status} />
                            <div className="muted small">
                              <When value={last.created_at} />
                            </div>
                          </div>
                        ) : (
                          <span className="muted">Never</span>
                        )}
                      </td>
                      <td className="actions-col">
                        <button
                          type="button"
                          className="btn btn-small btn-primary"
                          disabled={Boolean(blocked)}
                          title={blocked || `Sweep ${formatAmount(fromUnits(line.available))} ${line.currency} home`}
                          onClick={() => payee && setDraft({ line, payee, amount: fromUnits(line.available), key: sweepKey(line.currency) })}
                        >
                          <Icon name="sweep" size={14} /> Sweep
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="Home sweeps"
        subtitle="Settlement payouts from the house account, newest first, with SWIFT status once released."
        actions={
          inFlight ? (
            <span className="muted small live">
              <span className="live-dot" aria-hidden="true" /> Auto-refreshing
            </span>
          ) : null
        }
      >
        {history.error && (
          <Notice tone="danger" title="Could not load sweeps" onRetry={() => void history.reload()}>
            {history.error}
          </Notice>
        )}
        {history.loading && !history.data ? (
          <Spinner label="Loading sweeps…" />
        ) : !sweeps.length ? (
          <EmptyState icon="sweep" title="No home sweeps yet">
            {history.data?.hasMore ? 'None in the newest payouts. Load older payouts to keep looking.' : 'Sweeps you send appear here with their status.'}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Created</th>
                  <th>Reference · request key</th>
                  <th className="num">Amount</th>
                  <th>Payee</th>
                  <th>Status</th>
                  <th>SWIFT</th>
                  <th className="actions-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sweeps.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Stamp value={row.created_at} />
                    </td>
                    <td className="mono">
                      {row.short_reference}
                      {row.unique_request_id && (
                        <div className="small muted cell-sub">
                          <CopyText value={row.unique_request_id} />
                        </div>
                      )}
                    </td>
                    <td className="num">
                      <Money amount={row.amount} currency={row.currency} />
                    </td>
                    <td>
                      {payeeName(row.beneficiary_id) || <span className="muted">Unknown payee</span>}
                      <div className="muted small">{humanize(row.payment_type)}</div>
                    </td>
                    <td>
                      <StatusBadge kind="payment" status={row.status} />
                      {row.failure_reason && <div className="text-danger small">{row.failure_reason}</div>}
                    </td>
                    <td>
                      <SwiftCell payment={row} onOpen={() => setSwift(row)} />
                    </td>
                    <td className="actions-col">
                      <span className="row-actions">
                        <button type="button" className="btn btn-small btn-secondary" onClick={() => setSwift(row)}>
                          <Icon name="globe" size={14} /> SWIFT
                        </button>
                        {PAYMENT_CANCELLABLE.includes(row.status) && (
                          <button type="button" className="btn btn-small btn-danger" onClick={() => setCancelling(row)}>
                            Cancel
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {history.data && history.data.scanned > 0 && (
          <div className="load-more">
            <span className="muted small">
              {sweeps.length} {sweeps.length === 1 ? 'sweep' : 'sweeps'} in the newest {history.data.scanned}{' '}
              {history.data.scanned === 1 ? 'payout' : 'payouts'}
            </span>
            {history.data.hasMore && (
              <button type="button" className="btn btn-small btn-secondary" onClick={() => setPages((n) => n + 1)} disabled={history.loading}>
                {history.loading ? 'Loading…' : 'Load older payouts'}
              </button>
            )}
          </div>
        )}
      </Card>

      {draft && (
        <ConfirmSweep
          draft={draft}
          onClose={() => setDraft(null)}
          onRegistered={() => void payees.reload()}
          onDone={() => {
            setDraft(null);
            setVersion((n) => n + 1);
          }}
        />
      )}
      {swift && <SwiftModal payment={swift} payee={payeeName(swift.beneficiary_id)} onClose={() => setSwift(null)} />}
      {cancelling && (
        <Modal
          title="Cancel home sweep?"
          subtitle={`${cancelling.short_reference} · ${formatAmount(cancelling.amount)} ${cancelling.currency}`}
          onClose={() => !busy && setCancelling(null)}
          width={460}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setCancelling(null)} disabled={busy}>
                Keep it
              </button>
              <button type="button" className="btn btn-danger" onClick={cancel} disabled={busy}>
                {busy ? 'Cancelling…' : 'Cancel sweep'}
              </button>
            </>
          }
        >
          <p>Currencycloud only cancels payouts that have not been released yet.</p>
        </Modal>
      )}
    </div>
  );
}

function HomePayeeBanner({
  home,
  choice,
  busy,
  onChoose,
  onConfirm,
}: {
  home: { payee?: HomePayee; options: HomePayee[] };
  choice: string;
  busy: boolean;
  onChoose: (account: string) => void;
  onConfirm: () => void;
}) {
  if (!home.options.length) {
    return (
      <Notice tone="warning" title={`No ${HOME_COUNTRY} payee yet`}>
        Add the PhonePe India settlement account as a beneficiary (bank country {HOME_COUNTRY}) in Currencycloud to enable sweeps.
      </Notice>
    );
  }
  if (!home.payee) {
    return (
      <Notice tone="warning" title="Choose the home payee">
        <span className="inline-form">
          <select value={choice} onChange={(event) => onChoose(event.target.value)} aria-label="Home payee">
            <option value="">Choose payee…</option>
            {home.options.map((option) => (
              <option key={option.account} value={option.account}>
                {homePayeeName(option)} · {maskNumber(option.primary.account_number || option.primary.iban)}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-small btn-secondary" disabled={!choice || busy} onClick={onConfirm}>
            Use for all sweeps
          </button>
        </span>
      </Notice>
    );
  }
  const { primary, records } = home.payee;
  return (
    <div className="payee-banner" aria-label="Home payee">
      <span className="payee-banner-icon" aria-hidden="true">
        <Icon name="bank" />
      </span>
      <div className="payee-banner-body">
        <div className="muted small">Home payee · every currency sweeps here</div>
        <div className="cell-title">{homePayeeName(home.payee)}</div>
        <div className="muted small">
          {primary.bank_name} ({primary.bank_country}) · {maskNumber(primary.account_number || primary.iban)} · {primary.bic_swift || 'no BIC'}
        </div>
      </div>
      <div className="payee-banner-ccys">
        <span className="muted small">Registered in</span>
        <span className="row-actions">
          {[...new Set(records.map((record) => record.currency))].map((currency) => (
            <span key={currency} className="ccy-chip">
              {currency}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

function ConfirmSweep({
  draft,
  onClose,
  onRegistered,
  onDone,
}: {
  draft: Draft;
  onClose: () => void;
  onRegistered: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; uncertain: boolean } | null>(null);
  const { payee, line } = draft;
  const [record, setRecord] = useState<Beneficiary | undefined>(() => recordFor(payee, line.currency));
  const details = record || payee.primary;
  const paymentType = details.payment_types.includes('priority') ? 'priority' : 'regular';
  const today = new Date().toISOString().slice(0, 10);
  const reference = `PhonePe home sweep ${today}`;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      let target = record;
      if (!target) {
        const registered = await createOnce(
          () => createBeneficiary(cloneParams(payee.primary, line.currency)),
          async () =>
            (await findBeneficiaries({ currency: line.currency, per_page: PER_PAGE })).rows.find(
              (row) => row.currency === line.currency && payeeAccount(row) === payee.account,
            ),
        );
        target = registered.row;
        setRecord(target);
        onRegistered();
        toast({ tone: 'info', title: `Home payee registered in ${line.currency}`, detail: `${beneficiaryLabel(target)} · ${target.currency}` });
      }
      const beneficiaryId = target.id;
      const { row, recovered } = await createOnce(
        () =>
          createPayment({
            currency: line.currency,
            beneficiary_id: beneficiaryId,
            amount: draft.amount,
            reason: 'SETTLEMENT home sweep',
            reference,
            unique_request_id: draft.key,
            payment_type: paymentType,
          }),
        () => findPaymentByKey(draft.key),
      );
      toast({
        tone: 'success',
        title: recovered ? 'Home sweep already recorded' : 'Home sweep created',
        detail: `${row.short_reference} · ${formatAmount(row.amount)} ${row.currency} · ${statusMeta('payment', row.status).label}`,
      });
      onDone();
    } catch (caught) {
      setError({ message: errorText(caught), uncertain: caught instanceof CcError && caught.uncertain });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Sweep ${line.currency} home`}
      subtitle="Pays the whole sweepable balance to the India settlement account (the same payee for every currency)."
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Back
          </button>
          <button type="button" className="btn btn-primary" onClick={send} disabled={busy}>
            <Icon name="sweep" size={16} /> {busy ? 'Sending…' : error ? 'Retry with the same key' : 'Sweep to home'}
          </button>
        </>
      }
    >
      <div className="confirm-amount">
        <Money amount={draft.amount} currency={line.currency} />
      </div>
      <Kv
        items={[
          ['Payee', homePayeeName(payee)],
          ['Bank', `${details.bank_name} (${details.bank_country})`],
          ['Account', maskNumber(details.account_number || details.iban)],
          ['BIC / SWIFT', details.bic_swift],
          [
            `${line.currency} record`,
            record ? `${beneficiaryLabel(record)} · ${record.currency}` : <Badge tone="info">Registered first, same bank details</Badge>,
          ],
          ['Payment type', paymentType === 'priority' ? 'Priority (SWIFT)' : 'Regular (local)'],
          ['Reference', reference],
          ['Request key', <CopyText value={draft.key} />],
        ]}
      />
      <p className="muted small">
        Balance {formatAmount(line.balance)} − pending debits {formatAmount(fromUnits(line.pending))} = {formatAmount(draft.amount)} {line.currency}. The key
        goes in unique_request_id, so a retry cannot pay twice.
      </p>
      {error && (
        <Notice tone={error.uncertain ? 'warning' : 'danger'} title={error.uncertain ? 'Outcome unknown' : 'Sweep rejected'}>
          {error.message}
          {error.uncertain && ' Check Home sweeps below, or retry: the same key is reused.'}
        </Notice>
      )}
    </Modal>
  );
}
