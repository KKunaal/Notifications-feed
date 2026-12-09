import { useMemo, useState, type FormEvent } from 'react';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toasts';
import { Badge, Card, CopyText, EmptyState, Field, Kv, Notice, Pager, Spinner, Stamp, StatusBadge } from '../components/ui';
import { errorText } from '../lib/api';
import { allPages, createAccount, createContact, findAccounts, findContacts, findFundingAccounts, localPage, PER_PAGE } from '../lib/cc';
import { useDirectory } from '../lib/directory';
import { CURRENCIES, humanize } from '../lib/format';
import { useAsync } from '../lib/hooks';
import { MERCHANT_REFERENCE, providerKey, randomTag } from '../lib/keys';
import type { Account, Contact } from '../lib/types';

export function AccountsPage() {
  const directory = useDirectory();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [funding, setFunding] = useState<Account | null>(null);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const sorted = [...directory.accounts].sort((a, b) =>
      directory.isHouse(a.id) ? -1 : directory.isHouse(b.id) ? 1 : Date.parse(b.created_at) - Date.parse(a.created_at),
    );
    if (!needle) return sorted;
    return sorted.filter((account) =>
      [account.account_name, account.your_reference, account.short_reference, account.id].some((value) => value?.toLowerCase().includes(needle)),
    );
  }, [directory, query]);
  const current = localPage(rows, page);
  const withoutContact = directory.merchants.filter((account) => !directory.contactFor(account.id)).length;

  return (
    <div className="stack">
      <div className="stats">
        <div className="stat">
          <span className="stat-label">House account</span>
          <strong className="stat-value small-value">{directory.house?.account_name || '—'}</strong>
          <span className="muted small mono">{directory.house?.short_reference}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Merchant sub-accounts</span>
          <strong className="stat-value">{directory.loading && !directory.accounts.length ? '…' : directory.merchants.length}</strong>
        </div>
        <div className="stat">
          <span className="stat-label">Merchants without a contact</span>
          <strong className={`stat-value ${withoutContact ? 'text-warning' : ''}`}>{withoutContact}</strong>
          <span className="muted small">A contact is needed to act on a merchant's behalf</span>
        </div>
      </div>

      <Card
        title="Accounts"
        subtitle="The house account and every merchant sub-account under it."
        actions={
          <>
            <label className="search">
              <Icon name="search" size={16} />
              <input
                type="search"
                placeholder="Search name, reference or ID"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
              />
            </label>
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={16} /> New merchant sub-account
            </button>
          </>
        }
      >
        {directory.error && (
          <Notice tone="danger" title="Could not load accounts" onRetry={() => void directory.refresh()}>
            {directory.error}
          </Notice>
        )}
        {directory.loading && !directory.accounts.length ? (
          <Spinner label="Loading accounts…" />
        ) : !rows.length ? (
          <EmptyState icon="accounts" title={query ? 'No account matches the search' : 'No accounts yet'} />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Type</th>
                    <th>Your reference</th>
                    <th>Short reference</th>
                    <th>Status</th>
                    <th>Contact</th>
                    <th>Created</th>
                    <th className="actions-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {current.rows.map((account) => {
                    const contact = directory.contactFor(account.id);
                    const house = directory.isHouse(account.id);
                    return (
                      <tr key={account.id}>
                        <td>
                          <div className="cell-title">{account.account_name}</div>
                          <CopyText value={account.id} display={`${account.id.slice(0, 8)}…`} />
                        </td>
                        <td>{house ? <Badge tone="info">House</Badge> : <Badge tone="neutral">Merchant</Badge>}</td>
                        <td className="mono">{account.your_reference || <span className="muted">—</span>}</td>
                        <td className="mono">{account.short_reference}</td>
                        <td>
                          <StatusBadge kind="account" status={account.status} />
                        </td>
                        <td>
                          <ContactCell contact={contact} />
                        </td>
                        <td>
                          <Stamp value={account.created_at} />
                        </td>
                        <td className="actions-col">
                          <button type="button" className="btn btn-small btn-secondary" onClick={() => setFunding(account)}>
                            <Icon name="bank" size={14} /> Funding details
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
      {creating && <CreateMerchantModal onClose={() => setCreating(false)} />}
      {funding && <FundingModal account={funding} onClose={() => setFunding(null)} />}
    </div>
  );
}

function ContactCell({ contact }: { contact?: Contact }) {
  if (!contact) return <Badge tone="warning">No contact</Badge>;
  return (
    <div>
      <div>
        {contact.first_name} {contact.last_name}
      </div>
      <span className="muted small mono" title="Contact ID, used as on_behalf_of">
        {contact.id.slice(0, 8)}… · {humanize(contact.status)}
      </span>
    </div>
  );
}

function FundingModal({ account, onClose }: { account: Account; onClose: () => void }) {
  const directory = useDirectory();
  const [currency, setCurrency] = useState('USD');
  const scope = directory.scopeFor(account.id);
  const state = useAsync(
    () => allPages((page) => findFundingAccounts({ currency, account_id: account.id, ...(scope || {}), page, per_page: PER_PAGE })),
    [currency, account.id],
  );

  return (
    <Modal title="Funding details" subtitle={`${account.account_name} · receiving bank details for inbound funds`} onClose={onClose} width={860}>
      <div className="toolbar">
        <Field label="Currency">
          <select value={currency} onChange={(event) => setCurrency(event.target.value)}>
            {CURRENCIES.map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
        </Field>
      </div>
      {state.error && (
        <Notice tone="danger" title="Could not load funding details" onRetry={() => void state.reload()}>
          {state.error}
        </Notice>
      )}
      {state.loading && !state.data ? (
        <Spinner label="Loading…" />
      ) : state.data && !state.data.length ? (
        <EmptyState icon="bank" title={`No ${currency} funding details`}>
          Currencycloud has not issued receiving details in {currency} for this account.
        </EmptyState>
      ) : state.data ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Payment type</th>
                <th>Account holder</th>
                <th>Account number</th>
                <th>Routing code</th>
                <th>Bank</th>
                <th>Bank country</th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((row) => (
                <tr key={row.id}>
                  <td>{humanize(row.payment_type)}</td>
                  <td>{row.account_holder_name}</td>
                  <td>
                    <CopyText value={row.account_number} />
                    <div className="muted small">{humanize(row.account_number_type)}</div>
                  </td>
                  <td>
                    <CopyText value={row.routing_code} />
                    <div className="muted small">{humanize(row.routing_code_type)}</div>
                  </td>
                  <td>
                    {row.bank_name}
                    <div className="muted small">{row.bank_address}</div>
                  </td>
                  <td>{row.bank_country}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Modal>
  );
}

type StepId = 'check' | 'account' | 'contact' | 'refresh';
type StepState = 'idle' | 'running' | 'done' | 'skipped' | 'failed';
type Step = { id: StepId; label: string; state: StepState; detail?: string };

const STEPS: Step[] = [
  { id: 'check', label: 'Check the merchant reference', state: 'idle' },
  { id: 'account', label: 'Create the sub-account', state: 'idle' },
  { id: 'contact', label: 'Create the merchant contact', state: 'idle' },
  { id: 'refresh', label: 'Refresh the account list', state: 'idle' },
];

const DEFAULTS = {
  reference: '',
  accountName: '',
  street: '10 Sample Road',
  city: 'London',
  postalCode: 'EC1A 1AA',
  country: 'GB',
  firstName: 'Demo',
  lastName: 'Operator',
  email: 'operator@example.com',
  phone: '+442079460000',
  dateOfBirth: '1990-01-01',
  identificationType: 'incorporation_number',
  identificationValue: '12345678',
  countryOfIncorporation: 'GB',
  dateOfIncorporation: '2018-01-01',
  industryType: 'Retail',
  website: 'no_website_available',
  legalEntitySubType: 'limited_liability_company',
  customerRisk: 'LOW',
  monthlyVolume: '10',
  monthlyValue: '1000',
  currencies: 'USD',
  countries: 'GB,US,IN',
};
type Form = typeof DEFAULTS;

const list = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim().toUpperCase())
    .filter(Boolean);

function validate(form: Form): Partial<Record<keyof Form, string>> {
  const errors: Partial<Record<keyof Form, string>> = {};
  if (!MERCHANT_REFERENCE.test(form.reference)) errors.reference = 'Up to 40 letters, digits, "-" or "_".';
  if (!form.accountName.trim()) errors.accountName = 'Required.';
  if (!form.street.trim()) errors.street = 'Required.';
  if (!form.city.trim()) errors.city = 'Required.';
  if (!/^[A-Z]{2}$/.test(form.country)) errors.country = 'Two-letter country code, e.g. GB.';
  if (!form.firstName.trim()) errors.firstName = 'Required.';
  if (!form.lastName.trim()) errors.lastName = 'Required.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errors.email = 'Enter a valid email address.';
  if (!/^\+?[0-9 ]{6,20}$/.test(form.phone)) errors.phone = 'Enter a phone number, e.g. +442079460000.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.dateOfBirth)) errors.dateOfBirth = 'Use YYYY-MM-DD.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.dateOfIncorporation)) errors.dateOfIncorporation = 'Use YYYY-MM-DD.';
  if (!list(form.currencies).every((code) => /^[A-Z]{3}$/.test(code))) errors.currencies = 'Comma-separated currency codes.';
  if (!list(form.countries).every((code) => /^[A-Z]{2}$/.test(code))) errors.countries = 'Comma-separated country codes.';
  return errors;
}

function CreateMerchantModal({ onClose }: { onClose: () => void }) {
  const directory = useDirectory();
  const toast = useToast();
  const [form, setForm] = useState<Form>(() => ({ ...DEFAULTS, reference: `MER-${randomTag(5)}` }));
  const [loginTag] = useState(() => randomTag(4).toLowerCase());
  const [steps, setSteps] = useState<Step[]>(STEPS);
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<{ account: Account; contact: Contact } | null>(null);
  const [touched, setTouched] = useState(false);
  const errors = validate(form);
  const valid = Object.keys(errors).length === 0;
  const started = steps.some((step) => step.state !== 'idle');

  const set = (key: keyof Form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });
  const mark = (id: StepId, state: StepState, detail?: string) =>
    setSteps((list) => list.map((step) => (step.id === id ? { ...step, state, detail } : step)));

  const run = async (event?: FormEvent) => {
    event?.preventDefault();
    setTouched(true);
    if (!valid || running) return;
    setRunning(true);
    setFailure(null);
    setSteps(STEPS);
    const accountRef = providerKey('acct', form.reference);
    const contactRef = providerKey('ctc', form.reference);
    let stepId: StepId = 'check';
    try {
      mark('check', 'running');
      let account = (await findAccounts({ your_reference: accountRef })).rows[0];
      mark('check', 'done', account ? `${accountRef} already exists (${account.short_reference}); it will be reused.` : `${accountRef} is free.`);

      stepId = 'account';
      if (account) {
        mark('account', 'skipped', 'Already created.');
      } else {
        mark('account', 'running');
        account = await createAccount(
          {
            your_reference: accountRef,
            account_name: form.accountName.trim(),
            legal_entity_type: 'company',
            street: form.street.trim(),
            city: form.city.trim(),
            postal_code: form.postalCode.trim(),
            country: form.country,
            identification_type: form.identificationType,
            identification_value: form.identificationValue,
            country_of_incorporation: form.countryOfIncorporation,
            date_of_incorporation: form.dateOfIncorporation,
            industry_type: form.industryType,
            business_website_url: form.website,
            legal_entity_sub_type: form.legalEntitySubType,
            trading_address_street: form.street.trim(),
            trading_address_city: form.city.trim(),
            trading_address_country: form.country,
            customer_risk: form.customerRisk,
            expected_monthly_activity_volume: form.monthlyVolume,
            expected_monthly_activity_value: form.monthlyValue,
            expected_transaction_currencies: list(form.currencies),
            expected_transaction_countries: list(form.countries),
          },
          accountRef,
        );
        mark('account', 'done', `Created ${account.short_reference}.`);
      }

      stepId = 'contact';
      mark('contact', 'running');
      const contacts = (await findContacts({ account_id: account.id })).rows;
      let contact = contacts.find((row) => row.your_reference === contactRef) || contacts[0];
      if (contact) {
        mark('contact', 'skipped', `Using ${contact.first_name} ${contact.last_name}.`);
      } else {
        contact = await createContact(
          {
            account_id: account.id,
            your_reference: contactRef,
            login_id: `ccx-${form.reference.toLowerCase()}-${loginTag}`,
            first_name: form.firstName.trim(),
            last_name: form.lastName.trim(),
            email_address: form.email.trim(),
            phone_number: form.phone.replace(/\s/g, ''),
            date_of_birth: form.dateOfBirth,
          },
          contactRef,
        );
        mark('contact', 'done', `Created ${contact.first_name} ${contact.last_name} (${humanize(contact.status)}).`);
      }

      stepId = 'refresh';
      mark('refresh', 'running');
      await directory.refresh();
      mark('refresh', 'done');
      setResult({ account, contact });
      toast({ tone: 'success', title: 'Merchant sub-account ready', detail: `${account.account_name} · ${account.short_reference}` });
    } catch (caught) {
      mark(stepId, 'failed', errorText(caught));
      setFailure(errorText(caught));
    } finally {
      setRunning(false);
    }
  };

  const footer = result ? (
    <button type="button" className="btn btn-primary" onClick={onClose}>
      Done
    </button>
  ) : (
    <>
      <button type="button" className="btn btn-secondary" onClick={onClose} disabled={running}>
        Cancel
      </button>
      <button type="submit" form="create-merchant" className="btn btn-primary" disabled={running || (touched && !valid)}>
        <Icon name="plus" size={16} /> {running ? 'Working…' : failure ? 'Retry' : 'Create sub-account'}
      </button>
    </>
  );

  return (
    <Modal title="New merchant sub-account" subtitle="Creates a Currencycloud sub-account and its contact under the house account." onClose={running ? () => undefined : onClose} width={760} footer={footer}>
      {started && (
        <ol className="stepper">
          {steps.map((step) => (
            <li key={step.id} className={`step step-${step.state}`}>
              <span className="step-icon" aria-hidden="true">
                {step.state === 'done' || step.state === 'skipped' ? <Icon name="check" size={14} /> : step.state === 'failed' ? <Icon name="x" size={14} /> : step.state === 'running' ? <span className="spinner small" /> : null}
              </span>
              <div>
                <strong>{step.label}</strong>
                {step.detail && <div className="muted small">{step.detail}</div>}
              </div>
            </li>
          ))}
        </ol>
      )}
      {failure && (
        <Notice tone="danger" title="Not finished">
          {failure} Retry continues from where it stopped; nothing is created twice.
        </Notice>
      )}
      {result ? (
        <Kv
          items={[
            ['Account', result.account.account_name],
            ['Account ID', <CopyText value={result.account.id} />],
            ['Your reference', <span className="mono">{result.account.your_reference}</span>],
            ['Short reference', <span className="mono">{result.account.short_reference}</span>],
            ['Contact ID (on_behalf_of)', <CopyText value={result.contact.id} />],
            ['Contact status', humanize(result.contact.status)],
          ]}
        />
      ) : (
        <form id="create-merchant" className="form" onSubmit={run} noValidate>
          <fieldset disabled={running}>
            <legend>Merchant</legend>
            <div className="grid-2">
              <Field label="Merchant reference" hint="Stored as cbc_acct_<reference>; reruns reuse the account." error={touched ? errors.reference : null}>
                <input value={form.reference} onChange={set('reference')} />
              </Field>
              <Field label="Legal name" error={touched ? errors.accountName : null}>
                <input value={form.accountName} onChange={set('accountName')} placeholder="Demo Textiles Ltd" autoFocus />
              </Field>
              <Field label="Street" error={touched ? errors.street : null}>
                <input value={form.street} onChange={set('street')} />
              </Field>
              <Field label="City" error={touched ? errors.city : null}>
                <input value={form.city} onChange={set('city')} />
              </Field>
              <Field label="Postal code">
                <input value={form.postalCode} onChange={set('postalCode')} />
              </Field>
              <Field label="Country" error={touched ? errors.country : null}>
                <input value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value.toUpperCase() })} maxLength={2} />
              </Field>
            </div>
          </fieldset>
          <fieldset disabled={running}>
            <legend>Contact</legend>
            <div className="grid-2">
              <Field label="First name" error={touched ? errors.firstName : null}>
                <input value={form.firstName} onChange={set('firstName')} />
              </Field>
              <Field label="Last name" error={touched ? errors.lastName : null}>
                <input value={form.lastName} onChange={set('lastName')} />
              </Field>
              <Field label="Email" error={touched ? errors.email : null}>
                <input type="email" value={form.email} onChange={set('email')} />
              </Field>
              <Field label="Phone" error={touched ? errors.phone : null}>
                <input value={form.phone} onChange={set('phone')} />
              </Field>
              <Field label="Date of birth" error={touched ? errors.dateOfBirth : null}>
                <input value={form.dateOfBirth} onChange={set('dateOfBirth')} placeholder="YYYY-MM-DD" />
              </Field>
              <Field label="Login ID" hint="Generated; unique across Currencycloud.">
                <input value={`ccx-${form.reference.toLowerCase()}-${loginTag}`} readOnly />
              </Field>
            </div>
          </fieldset>
          <details className="details">
            <summary>Compliance details (demo defaults)</summary>
            <fieldset disabled={running}>
              <div className="grid-3">
                <Field label="Identification type">
                  <input value={form.identificationType} onChange={set('identificationType')} />
                </Field>
                <Field label="Identification value">
                  <input value={form.identificationValue} onChange={set('identificationValue')} />
                </Field>
                <Field label="Country of incorporation">
                  <input value={form.countryOfIncorporation} onChange={set('countryOfIncorporation')} maxLength={2} />
                </Field>
                <Field label="Date of incorporation" error={touched ? errors.dateOfIncorporation : null}>
                  <input value={form.dateOfIncorporation} onChange={set('dateOfIncorporation')} />
                </Field>
                <Field label="Industry">
                  <input value={form.industryType} onChange={set('industryType')} />
                </Field>
                <Field label="Website">
                  <input value={form.website} onChange={set('website')} />
                </Field>
                <Field label="Legal entity sub-type">
                  <input value={form.legalEntitySubType} onChange={set('legalEntitySubType')} />
                </Field>
                <Field label="Customer risk">
                  <select value={form.customerRisk} onChange={set('customerRisk')}>
                    <option>LOW</option>
                    <option>MEDIUM</option>
                    <option>HIGH</option>
                  </select>
                </Field>
                <Field label="Monthly volume / value">
                  <span className="input-pair">
                    <input value={form.monthlyVolume} onChange={set('monthlyVolume')} aria-label="Monthly volume" />
                    <input value={form.monthlyValue} onChange={set('monthlyValue')} aria-label="Monthly value" />
                  </span>
                </Field>
                <Field label="Expected currencies" error={touched ? errors.currencies : null}>
                  <input value={form.currencies} onChange={set('currencies')} />
                </Field>
                <Field label="Expected countries" error={touched ? errors.countries : null}>
                  <input value={form.countries} onChange={set('countries')} />
                </Field>
              </div>
            </fieldset>
          </details>
        </form>
      )}
    </Modal>
  );
}
