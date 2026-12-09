// A small in-memory stand-in for the Currencycloud demo API, shaped after real demo responses.
// Used by tests, the browser walkthrough (npm run e2e) and offline demos (node test/fake-cc.js).
import crypto from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

export const FAKE_LOGIN = { loginId: 'demo@example.com', apiKey: 'a'.repeat(64) };

const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00');
const money = (cents) => (cents / 100).toFixed(2);
const cents = (value) => Math.round(Number(value) * 100);
const shortRef = (prefix) =>
  `${prefix}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

function error(status, errorCode, field, code, message) {
  return { status, body: { error_code: errorCode, error_messages: { [field]: [{ code, message, params: {} }] } } };
}

function paginate(rows, query, defaultOrder = 'created_at') {
  const order = query.order || defaultOrder;
  const desc = query.order_asc_desc === 'desc';
  const sorted = [...rows].sort((a, b) => {
    const x = String(a[order] ?? '');
    const y = String(b[order] ?? '');
    return (x < y ? -1 : x > y ? 1 : 0) * (desc ? -1 : 1);
  });
  const perPage = Math.min(Math.max(Number(query.per_page) || 25, 1), 100);
  const totalPages = Math.max(1, Math.ceil(sorted.length / perPage));
  const page = Math.max(Number(query.page) || 1, 1);
  return {
    rows: sorted.slice((page - 1) * perPage, page * perPage),
    pagination: {
      total_entries: sorted.length,
      total_pages: totalPages,
      current_page: page,
      per_page: perPage,
      previous_page: page > 1 ? page - 1 : -1,
      next_page: page < totalPages ? page + 1 : -1,
      order,
      order_asc_desc: desc ? 'desc' : 'asc',
    },
  };
}

function createState() {
  const created = '2026-12-01T09:00:00+00:00';
  const house = { id: 'f3cf1d1a-871d-4f89-8673-84cae79bbb1f', account_name: 'Phonepe', short_reference: '231201-00001' };
  const state = {
    tokens: new Map(),
    accounts: [],
    contacts: [],
    balances: [],
    fundingAccounts: [],
    transactions: [],
    transfers: [],
    beneficiaries: [],
    payments: [],
    senders: new Map(),
    idempotency: new Map(),
    house,
  };
  const account = (id, name, reference, createdAt) => ({
    id, account_name: name, brand: 'currencycloud', your_reference: reference, status: 'enabled',
    street: '10 Sample Road', city: 'London', state_or_province: null, country: 'GB', postal_code: 'EC1A 1AA',
    spread_table: 'no_markup', legal_entity_type: 'company', created_at: createdAt, updated_at: createdAt,
    identification_type: 'incorporation_number', identification_value: '12345678',
    short_reference: `${createdAt.slice(2, 10).replace(/-/g, '')}-${String(state.accounts.length + 1).padStart(5, '0')}`,
    api_trading: true, online_trading: true, phone_trading: true, process_third_party_funds: false,
    settlement_type: 'net', agent_or_reliance: false, terms_and_conditions_accepted: null,
    bank_account_verified: 'no',
  });
  state.accounts.push({ ...account(house.id, house.account_name, 'phonepe_house', created), short_reference: house.short_reference });
  addFunding(state, house.id, house.account_name);
  state.contacts.push(contactRow(uuid(), house.id, house.account_name, 'Kunal', 'Operator', 'house-login', created));
  const merchants = [
    ['cc71c201-35c0-459a-9945-53ab800f62d4', 'Demo Textiles', 'cbc_acct_MER-1001', '2026-12-02T10:00:00+00:00'],
    ['1ce442fd-6b1e-4a87-9d1e-3b0f6d7c2a10', 'Spice Exports', 'cbc_acct_MER-1002', '2026-12-03T10:00:00+00:00'],
  ];
  for (const [id, name, reference, createdAt] of merchants) {
    state.accounts.push(account(id, name, reference, createdAt));
    state.contacts.push(contactRow(uuid(), id, name, 'Demo', 'Operator', `${reference}-ops`, createdAt));
    addFunding(state, id, name);
  }
  setBalance(state, house.id, 'USD', 125000);
  setBalance(state, house.id, 'EUR', 30000);
  setBalance(state, house.id, 'GBP', 0);
  setBalance(state, merchants[0][0], 'USD', 50000);
  setBalance(state, merchants[1][0], 'USD', 12000);

  const bene = (...args) => beneRow(state, created, ...args);
  state.beneficiaries.push(
    // One India settlement account. Only the EUR record exists, so a USD sweep registers the USD record first.
    // Real Currencycloud returns the deprecated `name` as null.
    { ...bene(uuid(), 'PhonePe Private Limited', 'EUR', 'IN', ['priority'], 'cbc_bene_CBCT-INCA-EUR', true), name: null },
    bene(uuid(), 'Demo Payee GmbH', 'EUR', 'DE', ['regular'], 'cbc_bene_CBCT-BENE-DE', false),
  );
  return state;
}

function beneRow(state, created, id, name, currency, country, types, reference, isDefault) {
  return {
    id, bank_account_holder_name: name, name, email: null, payment_types: types, beneficiary_address: ['Tower 1'],
    beneficiary_country: country, beneficiary_entity_type: 'company', beneficiary_company_name: name,
    beneficiary_first_name: null, beneficiary_last_name: null, beneficiary_city: country === 'IN' ? 'Mumbai' : 'Berlin',
    beneficiary_postcode: null, beneficiary_state_or_province: null, beneficiary_date_of_birth: null,
    beneficiary_identification_type: null, beneficiary_identification_value: null, bank_country: country,
    bank_name: country === 'IN' ? 'HDFC BANK LIMITED' : 'DEUTSCHE BANK', bank_account_type: null, currency,
    account_number: '50200012345678', routing_code_type_1: null, routing_code_value_1: null, routing_code_type_2: null,
    routing_code_value_2: null, bic_swift: country === 'IN' ? 'HDFCINBBXXX' : 'DEUTDEFFXXX', iban: null,
    default_beneficiary: isDefault ? 'true' : 'false', creator_contact_id: state.contacts[0].id, bank_address: [],
    business_nature: null, company_website: null, created_at: created, updated_at: created,
    beneficiary_external_reference: reference, account_id: state.house.id,
  };
}

function contactRow(id, accountId, accountName, first, last, loginId, createdAt) {
  return {
    login_id: loginId, id, first_name: first, last_name: last, account_id: accountId, account_name: accountName,
    status: 'enabled', locale: 'en', timezone: 'Europe/London', email_address: 'operator@example.com',
    mobile_phone_number: null, phone_number: '+442079460000', your_reference: null, date_of_birth: '1990-01-01',
    created_at: createdAt, updated_at: createdAt,
  };
}

function addFunding(state, accountId, name) {
  const accountNumber = String(Math.floor(1e9 + Math.random() * 9e9));
  for (const [type, code] of [['wire_routing_number', '026073150'], ['ach_routing_number', '026073008']]) {
    state.fundingAccounts.push({
      id: uuid(), account_id: accountId, account_number: accountNumber, account_number_type: 'account_number',
      account_holder_name: name, bank_name: 'Community Federal Savings Bank', bank_address: '89-16 Jamaica Ave, Woodhaven, NY',
      bank_country: 'US', currency: 'USD', payment_type: 'regular', routing_code: code, routing_code_type: type,
      created_at: now(), updated_at: now(),
    });
  }
}

function balanceRow(state, accountId, currency) {
  return state.balances.find((b) => b.account_id === accountId && b.currency === currency);
}

function setBalance(state, accountId, currency, amountCents) {
  let row = balanceRow(state, accountId, currency);
  if (!row) {
    row = { id: uuid(), account_id: accountId, currency, amount: '0.00', created_at: now(), updated_at: now() };
    state.balances.push(row);
  }
  row.amount = money(amountCents);
  row.updated_at = now();
  return row;
}

function adjust(state, accountId, currency, delta) {
  const row = balanceRow(state, accountId, currency);
  return setBalance(state, accountId, currency, (row ? cents(row.amount) : 0) + delta);
}

function transaction(state, fields) {
  const row = {
    id: uuid(), balance_id: balanceRow(state, fields.account_id, fields.currency)?.id || uuid(), balance_amount: null,
    reason: '', settles_at: null, created_at: now(), updated_at: now(), completed_at: null, ...fields,
  };
  state.transactions.push(row);
  return row;
}

export function startFakeCc({ port = 0, notifyUrl, notifySecret, screening = true, tracking = false, delays = {} } = {}) {
  const state = createState();
  const wait = { transfer: 800, inbound: 1500, release: 4000, ...delays };
  const timers = new Set();
  const later = (ms, fn) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  };

  function notify(messageType, notificationType, body) {
    if (!notifyUrl) return;
    const text = JSON.stringify({ header: { message_type: messageType, notification_type: notificationType }, body });
    const headers = { 'Content-Type': 'text/plain', 'User-Agent': 'Ruby' };
    if (notifySecret) headers['x-hmac-digest-sha-512'] = crypto.createHmac('sha512', notifySecret).update(text).digest('hex');
    fetch(notifyUrl, { method: 'POST', headers, body: text }).catch(() => {});
  }
  const txNotify = (row, type) => notify('cash_manager_transaction', type, row);

  function completeTransfer(transfer) {
    if (transfer.status !== 'pending') return;
    const source = balanceRow(state, transfer.source_account_id, transfer.currency);
    if (!source || cents(source.amount) < cents(transfer.amount)) return; // stays pending like CC
    adjust(state, transfer.source_account_id, transfer.currency, -cents(transfer.amount));
    adjust(state, transfer.destination_account_id, transfer.currency, cents(transfer.amount));
    transfer.status = 'completed';
    transfer.updated_at = transfer.completed_at = now();
    for (const row of state.transactions.filter((t) => t.related_entity_id === transfer.id)) {
      row.status = 'completed';
      row.updated_at = row.completed_at = row.settles_at = now();
      row.balance_amount = balanceRow(state, row.account_id, row.currency).amount;
    }
    notify('transfer', 'transfer_completed_notification', transfer);
  }

  function releasePayment(payment) {
    if (payment.status !== 'ready_to_send') return;
    adjust(state, state.house.id, payment.currency, -cents(payment.amount));
    payment.status = 'released';
    payment.transferred_at = payment.updated_at = now();
    payment.uetr = uuid();
    const row = state.transactions.find((t) => t.related_entity_id === payment.id);
    if (row) {
      row.status = 'completed';
      row.updated_at = row.completed_at = row.settles_at = now();
      row.balance_amount = balanceRow(state, row.account_id, row.currency).amount;
    }
    notify('payment', 'payment_released_notification', payment);
  }

  function settleInbound(row, accepted) {
    if (row.status !== 'pending') return;
    row.updated_at = now();
    if (accepted) {
      adjust(state, row.account_id, row.currency, cents(row.amount));
      row.status = 'completed';
      row.completed_at = row.settles_at = now();
      row.balance_amount = balanceRow(state, row.account_id, row.currency).amount;
      txNotify(row, 'cash_manager_transaction_notification');
    } else {
      row.status = 'deleted';
      txNotify(row, 'reject_cash_manager_transaction_notification');
    }
  }

  const contactAccount = (contactId) => state.contacts.find((c) => c.id === contactId)?.account_id;

  // Returns {status, body} or null when the route is unknown.
  function handle(method, path, query, form, headers) {
    if (method === 'POST' && path === '/v2/authenticate/api') {
      if (form.login_id !== FAKE_LOGIN.loginId || form.api_key !== FAKE_LOGIN.apiKey) {
        return error(401, 'auth_failed', 'username', 'invalid_supplied_credentials', 'Authentication failed with the supplied credentials');
      }
      const token = crypto.randomBytes(16).toString('hex');
      state.tokens.set(token, state.contacts[0].id);
      return { status: 200, body: { auth_token: token } };
    }
    const token = headers['x-auth-token'];
    if (!token || !state.tokens.has(token)) {
      return error(401, 'auth_failed', 'base', 'auth_token_expired', 'Authentication token expired or invalid');
    }
    if (method === 'POST' && path === '/v2/authenticate/close_session') {
      state.tokens.delete(token);
      return { status: 200, body: {} };
    }
    const scopeAccount = query.on_behalf_of ? contactAccount(query.on_behalf_of) : state.house.id;
    if (query.on_behalf_of && !scopeAccount) return error(400, 'invalid_on_behalf_of', 'on_behalf_of', 'contact_not_found', 'Contact not found');
    const inScope = (accountId) => {
      if (query.on_behalf_of) return accountId === scopeAccount;
      if (query.scope === 'all') return true;
      if (query.scope === 'clients') return accountId !== state.house.id;
      return accountId === state.house.id;
    };
    let match;

    if (method === 'GET' && path === '/v2/accounts/current') return { status: 200, body: state.accounts[0] };
    if (method === 'GET' && path === '/v2/contacts/current') return { status: 200, body: state.contacts[0] };
    if (method === 'POST' && path === '/v2/accounts/find') {
      const rows = state.accounts.filter((a) => !query.your_reference || a.your_reference === query.your_reference);
      const { rows: accounts, pagination } = paginate(rows, query);
      return { status: 200, body: { accounts, pagination } };
    }
    if ((match = path.match(/^\/v2\/accounts\/([0-9a-f-]{36})$/)) && method === 'GET') {
      const account = state.accounts.find((a) => a.id === match[1]);
      return account ? { status: 200, body: account } : error(404, 'account_not_found', 'id', 'account_not_found', 'Account was not found for this id');
    }
    if (method === 'POST' && path === '/v2/accounts/create') {
      const key = headers['idempotency-key'];
      if (key && state.idempotency.has(`acct:${key}`)) return { status: 200, body: state.idempotency.get(`acct:${key}`) };
      for (const field of ['account_name', 'legal_entity_type', 'street', 'city', 'country']) {
        if (!query[field]) return error(400, 'account_create_failed', field, `${field}_is_required`, `${field} is required`);
      }
      const created = now();
      const row = {
        ...state.accounts[1], id: uuid(), account_name: query.account_name, your_reference: query.your_reference || null,
        street: query.street, city: query.city, country: query.country, postal_code: query.postal_code || null,
        created_at: created, updated_at: created, short_reference: shortRef('AC'),
      };
      state.accounts.push(row);
      addFunding(state, row.id, row.account_name);
      if (key) state.idempotency.set(`acct:${key}`, row);
      return { status: 200, body: row };
    }
    if (method === 'POST' && path === '/v2/contacts/find') {
      const rows = state.contacts.filter((c) => !query.account_id || c.account_id === query.account_id);
      const { rows: contacts, pagination } = paginate(rows, query);
      return { status: 200, body: { contacts, pagination } };
    }
    if (method === 'POST' && path === '/v2/contacts/create') {
      const key = headers['idempotency-key'];
      if (key && state.idempotency.has(`ctc:${key}`)) return { status: 200, body: state.idempotency.get(`ctc:${key}`) };
      for (const field of ['account_id', 'first_name', 'last_name', 'email_address', 'phone_number']) {
        if (!query[field]) return error(400, 'contact_create_failed', field, `${field}_is_required`, `${field} is required`);
      }
      const account = state.accounts.find((a) => a.id === query.account_id);
      if (!account) return error(400, 'contact_create_failed', 'account_id', 'account_not_found', 'Account not found');
      if (query.login_id && state.contacts.some((c) => c.login_id === query.login_id)) {
        return error(400, 'contact_create_failed', 'login_id', 'login_id_is_already_taken', 'login_id is already taken');
      }
      const row = contactRow(uuid(), account.id, account.account_name, query.first_name, query.last_name, query.login_id || uuid().slice(0, 12), now());
      row.your_reference = query.your_reference || null;
      row.status = 'not_enabled';
      state.contacts.push(row);
      if (key) state.idempotency.set(`ctc:${key}`, row);
      return { status: 200, body: row };
    }
    if (method === 'GET' && path === '/v2/balances/find') {
      const { rows: balances, pagination } = paginate(state.balances.filter((b) => inScope(b.account_id)), query);
      return { status: 200, body: { balances, pagination } };
    }
    if ((match = path.match(/^\/v2\/balances\/([A-Z]{3})$/)) && method === 'GET') {
      const row = balanceRow(state, scopeAccount, match[1]);
      return row ? { status: 200, body: row } : error(404, 'balance_not_found', 'currency', 'balance_not_found', 'Balance not found');
    }
    if (method === 'GET' && path === '/v2/funding_accounts/find') {
      if (!query.currency) return error(400, 'funding_accounts_find_failed', 'currency', 'currency_is_required', 'currency is required');
      const accountId = query.account_id || scopeAccount;
      const rows = state.fundingAccounts.filter(
        (f) => f.account_id === accountId && f.currency === query.currency && (!query.payment_type || f.payment_type === query.payment_type),
      );
      const { rows: funding_accounts, pagination } = paginate(rows, query);
      return { status: 200, body: { funding_accounts, pagination } };
    }
    if (method === 'GET' && path === '/v2/transactions/find') {
      const rows = state.transactions.filter(
        (t) =>
          inScope(t.account_id) &&
          ['currency', 'related_entity_type', 'related_entity_id', 'status', 'type'].every((k) => !query[k] || t[k] === query[k]),
      );
      const { rows: transactions, pagination } = paginate(rows, query);
      return { status: 200, body: { transactions, pagination } };
    }
    if ((match = path.match(/^\/v2\/funding_transactions\/([0-9a-f-]{36})$/)) && method === 'GET') {
      const sender = state.senders.get(match[1]);
      return sender ? { status: 200, body: sender } : error(404, 'funding_transaction_not_found', 'id', 'not_found', 'Funding transaction not found');
    }
    if ((match = path.match(/^\/v2\/collections_screening\/([0-9a-f-]{36})\/complete$/)) && method === 'PUT') {
      if (!screening) {
        return { status: 403, body: { error_code: 'complete_screening_failed', error_messages: { base: { code: 'permission_denied', message: 'Access Denied', params: {} } } } };
      }
      const row = state.transactions.find((t) => t.related_entity_id === match[1] && t.related_entity_type === 'inbound_funds');
      if (!row) return error(404, 'complete_screening_failed', 'transaction_id', 'transaction_not_found', 'Transaction not found');
      if (row.status !== 'pending') return error(400, 'complete_screening_failed', 'transaction_id', 'transaction_not_pending', 'Transaction is not pending');
      const accepted = query.accepted === 'true';
      later(300, () => settleInbound(row, accepted));
      return { status: 200, body: { transaction_id: row.related_entity_id, account_id: row.account_id, house_account_id: state.house.id, result: { reason: query.reason, accepted } } };
    }
    if (method === 'POST' && path === '/v2/demo/funding/create') {
      const funding = state.fundingAccounts.find(
        (f) => f.account_number === query.receiver_account_number && (!query.receiver_routing_code || f.routing_code === query.receiver_routing_code),
      );
      if (!funding || (query.on_behalf_of && funding.account_id !== scopeAccount)) {
        return error(400, 'simulate_funding_failed', 'receiver_account_number', 'receiver_account_number_not_found', 'Receiver account number not found');
      }
      const reference = shortRef('IF');
      const row = transaction(state, {
        account_id: funding.account_id, currency: query.currency, amount: money(cents(query.amount)),
        type: 'credit', related_entity_type: 'inbound_funds', related_entity_id: query.id,
        related_entity_short_reference: reference, status: 'pending', action: 'funding',
      });
      state.senders.set(query.id, {
        id: query.id, amount: row.amount, currency: row.currency, rail: query.payment_rail || 'FPS',
        additional_information: query.sender_reference || null, receiving_account_routing_code: funding.routing_code,
        value_date: now(), receiving_account_number: funding.account_number, receiving_account_iban: null,
        created_at: row.created_at, updated_at: row.updated_at, completed_at: null,
        sender: {
          sender_id: uuid(), sender_address: query.sender_address || null, sender_country: query.sender_country || null,
          sender_name: query.sender_name || 'Test sender', sender_bic: null, sender_iban: null,
          sender_account_number: query.sender_account_number || null, sender_routing_code: query.sender_routing_code || null,
        },
      });
      txNotify(row, 'pending_cash_manager_transaction_notification');
      if (!screening) later(wait.inbound, () => settleInbound(row, query.action !== 'reject'));
      else if (query.action === 'reject') later(wait.inbound, () => settleInbound(row, false));
      return {
        status: 200,
        body: {
          id: query.id, account_id: funding.account_id, state: 'pending', sender_name: query.sender_name || 'Test sender',
          sender_reference: query.sender_reference || null, receiver_account_number: funding.account_number,
          receiver_routing_code: funding.routing_code, amount: row.amount, currency: row.currency,
          action: query.action || 'approve', payment_rail: query.payment_rail || 'FPS', provider: 'starling_bank',
          short_reference: reference, created_at: row.created_at, updated_at: row.updated_at,
        },
      };
    }
    if (method === 'POST' && path === '/v2/transfers/create') {
      for (const field of ['source_account_id', 'destination_account_id', 'currency', 'amount']) {
        if (!query[field]) return error(400, 'transfer_create_failed', field, `${field}_is_required`, `${field} is required`);
      }
      if (query.unique_request_id && state.transfers.some((t) => t.unique_request_id === query.unique_request_id)) {
        return error(400, 'transfer_create_failed', 'unique_request_id', 'duplicate_unique_request_id', 'unique_request_id has already been used');
      }
      for (const field of ['source_account_id', 'destination_account_id']) {
        if (!state.accounts.some((a) => a.id === query[field])) return error(400, 'transfer_create_failed', field, `${field.replace('_id', '')}_not_found`, 'Account not found');
      }
      if (!(cents(query.amount) > 0)) return error(400, 'transfer_create_failed', 'amount', 'amount_type_is_wrong', 'amount should be positive');
      const transfer = {
        id: uuid(), short_reference: shortRef('BT'), source_account_id: query.source_account_id,
        destination_account_id: query.destination_account_id, currency: query.currency, amount: money(cents(query.amount)),
        status: 'pending', reason: query.reason || '', created_at: now(), updated_at: now(), completed_at: null,
        creator_account_id: state.house.id, creator_contact_id: state.contacts[0].id, unique_request_id: query.unique_request_id || null,
      };
      state.transfers.push(transfer);
      for (const [accountId, type] of [[transfer.source_account_id, 'debit'], [transfer.destination_account_id, 'credit']]) {
        transaction(state, {
          account_id: accountId, currency: transfer.currency, amount: transfer.amount, type, related_entity_type: 'balance_transfer',
          related_entity_id: transfer.id, related_entity_short_reference: transfer.short_reference, status: 'pending',
          reason: transfer.reason, action: 'transfer',
        });
      }
      notify('transfer', 'transfer_created_notification', transfer);
      later(wait.transfer, () => completeTransfer(transfer));
      return { status: 200, body: transfer };
    }
    if (method === 'GET' && path === '/v2/transfers/find') {
      const rows = state.transfers.filter((t) =>
        ['unique_request_id', 'source_account_id', 'destination_account_id', 'status', 'currency', 'short_reference'].every((k) => !query[k] || t[k] === query[k]),
      );
      const { rows: transfers, pagination } = paginate(rows, query);
      return { status: 200, body: { transfers, pagination } };
    }
    if ((match = path.match(/^\/v2\/transfers\/([0-9a-f-]{36})(\/cancel)?$/))) {
      const transfer = state.transfers.find((t) => t.id === match[1]);
      if (!transfer) return error(404, 'transfer_not_found', 'id', 'transfer_not_found', 'Transfer not found');
      if (match[2] && method === 'POST') {
        if (transfer.status !== 'pending') return error(400, 'transfer_cancel_failed', 'status', 'transfer_not_pending', 'Only pending transfers can be cancelled');
        transfer.status = 'cancelled';
        transfer.updated_at = now();
        for (const row of state.transactions.filter((t) => t.related_entity_id === transfer.id)) row.status = 'deleted';
        return { status: 200, body: transfer };
      }
      if (!match[2] && method === 'GET') return { status: 200, body: transfer };
    }
    if (method === 'POST' && path === '/v2/beneficiaries/find') {
      const rows = state.beneficiaries.filter(
        (b) =>
          inScope(b.account_id) &&
          (!query.currency || b.currency === query.currency) &&
          (!query.default_beneficiary || b.default_beneficiary === query.default_beneficiary) &&
          (!query.beneficiary_external_reference || b.beneficiary_external_reference === query.beneficiary_external_reference),
      );
      const { rows: beneficiaries, pagination } = paginate(rows, query);
      return { status: 200, body: { beneficiaries: beneficiaries.map(({ account_id, ...b }) => b), pagination } };
    }
    if (method === 'POST' && path === '/v2/beneficiaries/create') {
      for (const field of ['bank_account_holder_name', 'bank_country', 'currency']) {
        if (!query[field]) return error(400, 'beneficiary_create_failed', field, `${field}_is_required`, `${field} is required`);
      }
      if (!query.account_number && !query.iban) {
        return error(400, 'beneficiary_create_failed', 'account_number', 'account_number_is_required', 'account_number is required');
      }
      const isDefault = String(query.default_beneficiary) === 'true';
      if (isDefault) {
        for (const other of state.beneficiaries) {
          if (other.account_id === state.house.id && other.currency === query.currency) other.default_beneficiary = 'false';
        }
      }
      const created = beneRow(state, now(), uuid(), query.bank_account_holder_name, query.currency, query.bank_country,
        query.payment_types || ['regular'], query.beneficiary_external_reference || null, isDefault);
      Object.assign(created, {
        name: query.name || null, beneficiary_company_name: query.beneficiary_company_name || null,
        bank_account_holder_name: query.bank_account_holder_name, account_number: query.account_number || null, iban: query.iban || null,
        bic_swift: query.bic_swift || null, bank_name: query.bank_name || created.bank_name, created_at: now(), updated_at: now(),
      });
      state.beneficiaries.push(created);
      const { account_id, ...body } = created;
      return { status: 200, body };
    }
    if ((match = path.match(/^\/v2\/beneficiaries\/([0-9a-f-]{36})$/))) {
      const bene = state.beneficiaries.find((b) => b.id === match[1]);
      if (!bene) return error(404, 'beneficiary_not_found', 'id', 'beneficiary_not_found', 'Beneficiary was not found for this id');
      if (method === 'POST' && query.default_beneficiary) {
        if (query.default_beneficiary === 'true') {
          for (const other of state.beneficiaries) {
            if (other.account_id === bene.account_id && other.currency === bene.currency) other.default_beneficiary = 'false';
          }
        }
        bene.default_beneficiary = query.default_beneficiary;
        bene.updated_at = now();
      }
      const { account_id, ...body } = bene;
      return { status: 200, body };
    }
    if (method === 'POST' && path === '/v2/payments/create') {
      for (const field of ['currency', 'beneficiary_id', 'amount', 'reason', 'reference', 'unique_request_id']) {
        if (!query[field]) return error(400, 'payment_create_failed', field, `${field}_is_required`, `${field} is required`);
      }
      if (state.payments.some((p) => p.unique_request_id === query.unique_request_id)) {
        return error(400, 'payment_create_failed', 'unique_request_id', 'duplicate_request', 'Duplicate request');
      }
      const bene = state.beneficiaries.find((b) => b.id === query.beneficiary_id && b.account_id === state.house.id);
      if (!bene) return error(400, 'payment_create_failed', 'beneficiary_id', 'invalid_beneficiary_id', 'Beneficiary not found');
      if (bene.currency !== query.currency) return error(400, 'payment_create_failed', 'currency', 'currency_mismatch', 'Currency does not match the beneficiary');
      const payment = {
        id: uuid(), amount: money(cents(query.amount)), beneficiary_id: bene.id, currency: query.currency,
        reference: query.reference, reason: query.reason, status: 'ready_to_send', creator_contact_id: state.contacts[0].id,
        payment_type: query.payment_type || 'regular', payment_date: now().slice(0, 10), estimated_arrival: null,
        transferred_at: '', authorisation_steps_required: '0', last_updater_contact_id: state.contacts[0].id,
        short_reference: shortRef('PAY'), conversion_id: null, failure_reason: '', payer_id: uuid(),
        payer_details_source: 'account', created_at: now(), updated_at: now(), payment_group_id: null,
        unique_request_id: query.unique_request_id, failure_returned_amount: '0.00', ultimate_beneficiary_name: null,
        purpose_code: query.purpose_code || null, charge_type: query.payment_type === 'priority' ? query.charge_type || 'shared' : null,
        fee_amount: null, fee_currency: null, review_status: 'passed', invoice_number: null, invoice_date: null,
      };
      state.payments.push(payment);
      transaction(state, {
        account_id: state.house.id, currency: payment.currency, amount: payment.amount, type: 'debit',
        related_entity_type: 'payment', related_entity_id: payment.id, related_entity_short_reference: payment.short_reference,
        status: 'pending', action: 'payment',
      });
      notify('payment', 'payment_ready_to_send_notification', payment);
      later(wait.release, () => releasePayment(payment));
      return { status: 200, body: payment };
    }
    if (method === 'GET' && path === '/v2/payments/find') {
      const rows = state.payments.filter(
        (p) =>
          (query.with_deleted === 'true' || p.status !== 'deleted') &&
          ['unique_request_id', 'beneficiary_id', 'status', 'currency', 'short_reference'].every((k) => !query[k] || p[k] === query[k]),
      );
      const { rows: payments, pagination } = paginate(rows, query);
      return { status: 200, body: { payments: payments.map(({ uetr, ...p }) => p), pagination } };
    }
    if ((match = path.match(/^\/v2\/payments\/([0-9a-f-]{36})(\/delete|\/tracking_info|\/submission_info)?$/))) {
      const payment = state.payments.find((p) => p.id === match[1]);
      if (!payment) return error(404, 'payment_not_found', 'id', 'payment_not_found', 'Payment was not found for this id');
      const { uetr, ...body } = payment;
      if (!match[2] && method === 'GET') return { status: 200, body };
      if (match[2] === '/delete' && method === 'POST') {
        if (!['new', 'ready_to_send'].includes(payment.status)) return error(400, 'payment_delete_failed', 'status', 'payment_cannot_be_deleted', 'Payment cannot be deleted');
        payment.status = 'deleted';
        payment.updated_at = now();
        for (const row of state.transactions.filter((t) => t.related_entity_id === payment.id)) row.status = 'deleted';
        return { status: 200, body: { ...body, status: 'deleted' } };
      }
      if (match[2] === '/tracking_info' && method === 'GET') {
        if (!tracking) {
          return { status: 403, body: { error_code: 'permission_denied', error_messages: { base: [{ code: 'permission_denied', message: "You do not have permission 'payment_tracking' to perform this operation", params: {} }] } } };
        }
        if (!uetr) return error(400, 'payment_tracking_failed', 'id', 'payment_is_not_executed', 'Payment is not executed');
        return {
          status: 200,
          body: {
            uetr, transaction_status: { status: 'processing', reason: 'transferred_and_tracked' },
            initiation_time: payment.transferred_at, completion_time: null, last_update_time: payment.transferred_at,
            payment_events: [{ tracker_event_type: 'customer_credit_transfer_payment', valid: true, transaction_status: { status: 'processing', reason: 'transferred_and_tracked' }, funds_available: null, forwarded_to_agent: null, from: 'TCCLGB3L', to: 'HDFCINBB', originator: 'TCCLGB3L', serial_parties: null, sender_acknowledgement_receipt: payment.transferred_at, instructed_amount: { currency: payment.currency, amount: payment.amount }, confirmed_amount: null, interbank_settlement_amount: { currency: payment.currency, amount: payment.amount }, interbank_settlement_date: payment.payment_date, charge_amount: null, charge_type: payment.charge_type, foreign_exchange_details: null, last_update_time: payment.transferred_at }],
          },
        };
      }
      if (match[2] === '/submission_info' && method === 'GET') {
        if (!uetr) return { status: 200, body: { status: null, submission_ref: null, format: null, message: null } };
        return {
          status: 200,
          body: {
            status: 'completed', submission_ref: `MXGT${payment.short_reference.slice(-6)}`, format: 'MT103',
            message: `{1:F01TCCLGB3LAXXX0000000000}{2:I103HDFCINBBXXXXN}{3:{121:${uetr}}}{4:\n:20:${payment.short_reference}\n:32A:${payment.payment_date.replace(/-/g, '').slice(2)}${payment.currency}${payment.amount.replace('.', ',')}\n:59:/${'50200012345678'}\n-}`,
          },
        };
      }
    }
    return null;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    const form = {};
    for (const [key, value] of new URLSearchParams(body)) {
      if (key.endsWith('[]')) (form[key.slice(0, -2)] ??= []).push(value);
      else form[key] = value;
    }
    const query = { ...Object.fromEntries(url.searchParams), ...form };
    const result = handle(req.method, url.pathname, query, form, req.headers) || error(404, 'not_found', 'base', 'not_found', 'Route not found');
    res.writeHead(result.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result.body));
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const { port: actual } = server.address();
      resolve({
        url: `http://127.0.0.1:${actual}`,
        state,
        close: () =>
          new Promise((done) => {
            for (const timer of timers) clearTimeout(timer);
            server.close(() => done());
          }),
      });
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const fake = await startFakeCc({
    port: Number(process.env.FAKE_CC_PORT) || 4010,
    notifyUrl: process.env.NOTIFY_URL || 'http://127.0.0.1:3000/api/notifications',
    screening: process.env.FAKE_SCREENING !== '0',
    tracking: process.env.FAKE_TRACKING === '1',
  });
  console.log(`Fake Currencycloud on ${fake.url}  (login ${FAKE_LOGIN.loginId} / API key ${'a'.repeat(8)}… 64 x "a")`);
}
