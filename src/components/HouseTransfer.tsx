import { useEffect, useState } from 'react';
import { CcError, errorText } from '../lib/api';
import { availability, createOnce, createTransfer, findTransferByKey } from '../lib/cc';
import { useDirectory } from '../lib/directory';
import { statusMeta } from '../lib/format';
import { useAsync } from '../lib/hooks';
import { fundTransferKey, transferKey } from '../lib/keys';
import { formatAmount, fromUnits, isAmount, toUnits } from '../lib/money';
import type { Transfer } from '../lib/types';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useToast } from './Toasts';
import { CopyText, Field, Kv, Money, Notice, Spinner } from './ui';

export type HouseTransferSource =
  | { kind: 'fund'; accountId: string; currency: string; amount: string; reference: string }
  | { kind: 'balance'; accountId: string; currency: string };

/**
 * Merchant sub-account → house account. A credited inbound fund moves exactly its amount under a key derived
 * from the fund, so it can only be moved once; a balance moves any amount up to what is available.
 */
export function HouseTransferModal({ source, onClose, onDone }: { source: HouseTransferSource; onClose: () => void; onDone: (transfer: Transfer) => void }) {
  const directory = useDirectory();
  const toast = useToast();
  const [key] = useState(() => (source.kind === 'fund' ? fundTransferKey(source.reference) : transferKey('th')));
  const [amount, setAmount] = useState(source.kind === 'fund' ? source.amount : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; uncertain: boolean } | null>(null);
  const house = directory.houseId;
  const scope = directory.scopeFor(source.accountId);

  const balances = useAsync(
    async () => (scope ? (await availability(scope, source.accountId)).find((row) => row.currency === source.currency) || null : null),
    [source.accountId, source.currency],
  );
  const available = balances.data?.available ?? 0n;

  useEffect(() => {
    if (source.kind === 'balance' && balances.data && !amount) setAmount(fromUnits(balances.data.available > 0n ? balances.data.available : 0n));
  }, [balances.data]);

  const problem = !house
    ? 'The house account is not loaded yet.'
    : !scope
      ? 'This merchant has no contact, so its balance cannot be read.'
      : !isAmount(amount)
        ? 'Enter a positive amount with at most 2 decimals.'
        : balances.data !== undefined && toUnits(amount) > available
          ? `More than the available ${formatAmount(fromUnits(available))} ${source.currency}.`
          : null;
  const ready = !problem && !balances.loading && !balances.error;

  const send = async () => {
    if (!ready || !house) return;
    setBusy(true);
    setError(null);
    try {
      const { row, recovered } = await createOnce(
        () =>
          createTransfer({
            source_account_id: source.accountId,
            destination_account_id: house,
            currency: source.currency,
            amount: fromUnits(toUnits(amount)),
            reason: key,
            unique_request_id: key,
          }),
        () => findTransferByKey(key),
      );
      toast({
        tone: 'success',
        title: recovered ? 'Transfer already recorded' : 'Transfer to house created',
        detail: `${row.short_reference} · ${formatAmount(row.amount)} ${row.currency} · ${statusMeta('transfer', row.status).label}`,
      });
      onDone(row);
    } catch (caught) {
      setError({ message: errorText(caught), uncertain: caught instanceof CcError && caught.uncertain });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Transfer to house"
      subtitle={
        source.kind === 'fund'
          ? `Moves inbound fund ${source.reference} from ${directory.accountName(source.accountId)} to the house account.`
          : `Moves ${source.currency} from ${directory.accountName(source.accountId)}'s balance to the house account.`
      }
      onClose={busy ? () => undefined : onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={send} disabled={busy || !ready}>
            <Icon name="send" size={16} /> {busy ? 'Sending…' : error ? 'Retry with the same key' : 'Transfer to house'}
          </button>
        </>
      }
    >
      {source.kind === 'fund' ? (
        <div className="confirm-amount">
          <Money amount={source.amount} currency={source.currency} />
        </div>
      ) : (
        <Field label={`Amount (${source.currency})`} error={amount && problem && balances.data !== undefined ? problem : null}>
          <span className="input-with-button">
            <input inputMode="decimal" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value.trim())} />
            <button type="button" className="btn btn-small btn-secondary" disabled={available <= 0n} onClick={() => setAmount(fromUnits(available))}>
              Max
            </button>
          </span>
        </Field>
      )}
      <Kv
        items={[
          ['From', directory.accountName(source.accountId)],
          ['To', `${directory.house?.account_name || 'House'} (house)`],
          ...(source.kind === 'fund' ? ([['Inbound fund', source.reference]] as [string, string][]) : []),
          [
            'Available',
            balances.loading && !balances.data ? (
              <Spinner label="Loading…" />
            ) : balances.data ? (
              <Money amount={fromUnits(available)} currency={source.currency} />
            ) : (
              `No ${source.currency} balance`
            ),
          ],
          ['Request key', <CopyText value={key} />],
        ]}
      />
      {source.kind === 'fund' && problem && balances.data !== undefined && (
        <Notice tone="warning" title="Not enough available">
          {problem} Part of the balance may already be pending in another transfer.
        </Notice>
      )}
      {balances.error && (
        <Notice tone="danger" title="Could not read the balance" onRetry={() => void balances.reload()}>
          {balances.error}
        </Notice>
      )}
      {error && (
        <Notice tone={error.uncertain ? 'warning' : 'danger'} title={error.uncertain ? 'Outcome unknown' : 'Transfer rejected'}>
          {error.message}
          {error.uncertain && ' Retry: the same key is reused, so it cannot move money twice.'}
        </Notice>
      )}
    </Modal>
  );
}
