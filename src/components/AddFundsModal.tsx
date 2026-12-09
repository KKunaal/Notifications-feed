import { useEffect, useState, type FormEvent } from 'react';
import { errorText } from '../lib/api';
import { allPages, emulateInbound, findFundingAccounts, PER_PAGE, railFor } from '../lib/cc';
import { useDirectory } from '../lib/directory';
import { randomTag, uuid } from '../lib/keys';
import { isAmount } from '../lib/money';
import { AccountSelect } from './AccountSelect';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { Field, Notice } from './ui';

const DEMO_CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD'];

type Buyer = {
  sender_name: string;
  sender_reference: string;
  sender_address: string;
  sender_country: string;
  sender_account_number: string;
  sender_routing_code: string;
};

const DEFAULT_BUYER: Buyer = {
  sender_name: 'Acme Imports Inc',
  sender_reference: '',
  sender_address: '500 Market Street, San Francisco, CA 94105',
  sender_country: 'US',
  sender_account_number: '123456789',
  sender_routing_code: '021000021',
};

const BUYER_FIELDS: [keyof Buyer, string, string?][] = [
  ['sender_name', 'Buyer name'],
  ['sender_reference', 'Payment reference', 'Shown to the merchant as the sender reference.'],
  ['sender_address', 'Buyer address'],
  ['sender_country', 'Buyer country', 'Two-letter ISO code, e.g. US.'],
  ['sender_account_number', 'Buyer account number'],
  ['sender_routing_code', 'Buyer routing code'],
];

export type DemoFunding = {
  id: string;
  reference: string;
  accountId: string;
  amount: string;
  currency: string;
  action: string;
  state: string;
  createdAt: string;
};

/** Demo only: POST /v2/demo/funding/create pretends a payer sent money to the account's receiving details. */
export function AddFundsModal({
  title,
  subtitle,
  submitLabel,
  initialAccount,
  initialCurrency,
  allowReject = true,
  includeHouse = true,
  onClose,
  onDone,
}: {
  title: string;
  subtitle: string;
  submitLabel: string;
  initialAccount?: string;
  initialCurrency?: string;
  allowReject?: boolean;
  includeHouse?: boolean;
  onClose: () => void;
  onDone: (funding: DemoFunding) => void;
}) {
  const directory = useDirectory();
  const [account, setAccount] = useState(initialAccount || '');
  const [currency, setCurrency] = useState(initialCurrency || 'USD');
  const [amount, setAmount] = useState('100.00');
  const [action, setAction] = useState('approve');
  const [buyer, setBuyer] = useState<Buyer>(() => ({ ...DEFAULT_BUYER, sender_reference: `INV-${randomTag(6)}` }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const currencies = DEMO_CURRENCIES.includes(currency) ? DEMO_CURRENCIES : [...DEMO_CURRENCIES, currency];

  useEffect(() => {
    if (!account && directory.merchants.length) setAccount(directory.merchants[0].id);
  }, [account, directory.merchants]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!account || !isAmount(amount)) {
      setError('Choose an account and enter a positive amount with at most 2 decimals.');
      return;
    }
    if (buyer.sender_country && !/^[A-Z]{2}$/.test(buyer.sender_country)) {
      setError('Buyer country must be a two-letter ISO code such as US.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const scope = directory.scopeFor(account);
      if (!scope) throw new Error('This merchant has no contact, so Currencycloud cannot be asked on its behalf.');
      const instructions = await allPages((page) =>
        findFundingAccounts({ currency, account_id: account, payment_type: 'regular', ...scope, page, per_page: PER_PAGE }),
      );
      const instruction =
        (currency === 'USD' && instructions.find((row) => row.routing_code_type === 'ach_routing_number')) || instructions[0];
      if (!instruction) throw new Error(`This account has no ${currency} receiving details, so it cannot receive ${currency}.`);
      const id = uuid();
      const result = await emulateInbound({
        id,
        receiver_account_number: instruction.account_number,
        receiver_routing_code: instruction.routing_code,
        amount,
        currency,
        action,
        payment_rail: railFor(instruction),
        ...Object.fromEntries(Object.entries(buyer).filter(([, value]) => value.trim())),
        ...scope,
      });
      onDone({
        id: result.id || id,
        reference: result.short_reference,
        accountId: account,
        amount,
        currency,
        action,
        state: result.state,
        createdAt: new Date().toISOString(),
      });
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      subtitle={subtitle}
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="demo-funding" className="btn btn-primary" disabled={busy}>
            <Icon name="inbound" size={16} /> {busy ? 'Sending…' : submitLabel}
          </button>
        </>
      }
    >
      <form id="demo-funding" className="form" onSubmit={submit} noValidate>
        <div className="grid-2">
          <Field label={includeHouse ? 'Receiving account' : 'Merchant'}>
            <AccountSelect value={account} onChange={setAccount} includeHouse={includeHouse} />
          </Field>
          <Field label="Currency" hint="Uses the account's regular receiving details (ACH for USD).">
            <select value={currency} onChange={(event) => setCurrency(event.target.value)}>
              {currencies.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </Field>
          <Field label="Amount">
            <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value.trim())} />
          </Field>
          {allowReject && (
            <Field label="Outcome" hint="Reject makes Currencycloud return the funds.">
              <select value={action} onChange={(event) => setAction(event.target.value)}>
                <option value="approve">Approve</option>
                <option value="reject">Reject</option>
              </select>
            </Field>
          )}
        </div>
        <h3 className="section-title">Buyer details</h3>
        <div className="grid-2">
          {BUYER_FIELDS.map(([name, label, hint]) => (
            <Field key={name} label={label} hint={hint}>
              <input
                value={buyer[name]}
                maxLength={name === 'sender_country' ? 2 : 255}
                onChange={(event) =>
                  setBuyer({ ...buyer, [name]: name === 'sender_country' ? event.target.value.toUpperCase() : event.target.value })
                }
              />
            </Field>
          ))}
        </div>
      </form>
      {error && (
        <Notice tone="danger" title="Not sent">
          {error}
        </Notice>
      )}
    </Modal>
  );
}
