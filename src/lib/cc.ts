import { ccCall, CcError } from './api';
import { sumUnits, toUnits } from './money';
import type {
  Account,
  Balance,
  Beneficiary,
  Contact,
  FundingAccount,
  FundingTransaction,
  Page,
  Pagination,
  Payment,
  SubmissionInfo,
  TrackingInfo,
  Transaction,
  Transfer,
} from './types';

export type Params = Record<string, string | number | boolean | string[] | undefined | null>;
export const PER_PAGE = 25;
export const NEWEST_FIRST = { order: 'created_at', order_asc_desc: 'desc' } as const;

async function list<T>(method: string, path: string, key: string, params: Params): Promise<Page<T>> {
  const data = await ccCall<Record<string, unknown>>(method, path, params);
  return { rows: (data[key] as T[]) || [], pagination: data.pagination as Pagination };
}

export async function allPages<T>(fetchPage: (page: number) => Promise<Page<T>>, maxPages = 40): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const result = await fetchPage(page);
    rows.push(...result.rows);
    if (!result.pagination || result.pagination.next_page === -1 || page >= result.pagination.total_pages) break;
  }
  return rows;
}

export const findAccounts = (params: Params) => list<Account>('POST', '/v2/accounts/find', 'accounts', params);
export const findContacts = (params: Params) => list<Contact>('POST', '/v2/contacts/find', 'contacts', params);
export const findBalances = (params: Params) => list<Balance>('GET', '/v2/balances/find', 'balances', params);
export const findFundingAccounts = (params: Params) =>
  list<FundingAccount>('GET', '/v2/funding_accounts/find', 'funding_accounts', params);
export const findTransactions = (params: Params) => list<Transaction>('GET', '/v2/transactions/find', 'transactions', params);
export const findTransfers = (params: Params) => list<Transfer>('GET', '/v2/transfers/find', 'transfers', params);
export const findBeneficiaries = (params: Params) =>
  list<Beneficiary>('POST', '/v2/beneficiaries/find', 'beneficiaries', params);
export const findPayments = (params: Params) => list<Payment>('GET', '/v2/payments/find', 'payments', params);

export const createAccount = (params: Params, key: string) =>
  ccCall<Account>('POST', '/v2/accounts/create', params, { idempotencyKey: key });
export const createContact = (params: Params, key: string) =>
  ccCall<Contact>('POST', '/v2/contacts/create', params, { idempotencyKey: key });

export const getFundingTransaction = (id: string, onBehalfOf?: string) =>
  ccCall<FundingTransaction>('GET', `/v2/funding_transactions/${id}`, { on_behalf_of: onBehalfOf });
export const completeScreening = (relatedEntityId: string, accepted: boolean, reason: string) =>
  ccCall<unknown>('PUT', `/v2/collections_screening/${relatedEntityId}/complete`, { accepted, reason });
export const emulateInbound = (params: Params) => ccCall<{ id: string; short_reference: string; state: string }>('POST', '/v2/demo/funding/create', params);

export const createTransfer = (params: Params) => ccCall<Transfer>('POST', '/v2/transfers/create', params);

export const createBeneficiary = (params: Params) => ccCall<Beneficiary>('POST', '/v2/beneficiaries/create', params);
export const setDefaultBeneficiary = (id: string) =>
  ccCall<Beneficiary>('POST', `/v2/beneficiaries/${id}`, { default_beneficiary: true });

export const createPayment = (params: Params) => ccCall<Payment>('POST', '/v2/payments/create', params);
export const getPayment = (id: string) => ccCall<Payment>('GET', `/v2/payments/${id}`);
export const deletePayment = (id: string) => ccCall<Payment>('POST', `/v2/payments/${id}/delete`);
export const getTrackingInfo = (id: string) => ccCall<TrackingInfo>('GET', `/v2/payments/${id}/tracking_info`);
export const getSubmissionInfo = (id: string) => ccCall<SubmissionInfo>('GET', `/v2/payments/${id}/submission_info`);

/** Pending debits per currency: money already promised that the balance still shows. */
export async function pendingDebits(scope: Params): Promise<Map<string, Transaction[]>> {
  const rows = await allPages((page) =>
    findTransactions({ ...scope, status: 'pending', type: 'debit', page, per_page: PER_PAGE }),
  );
  const byCurrency = new Map<string, Transaction[]>();
  for (const row of rows) byCurrency.set(row.currency, [...(byCurrency.get(row.currency) || []), row]);
  return byCurrency;
}

export type Availability = { accountId: string; currency: string; balance: string; pending: bigint; available: bigint; updatedAt: string };

/**
 * Balance minus pending debits per account and currency. `scope` is {} for the house, {on_behalf_of}
 * for one merchant or {scope: 'clients'} for every merchant; `accountId` narrows the result.
 */
export async function availability(scope: Params, accountId?: string): Promise<Availability[]> {
  const [balances, pending] = await Promise.all([
    allPages((page) => findBalances({ ...scope, page, per_page: PER_PAGE })),
    pendingDebits(scope),
  ]);
  return balances
    .filter((balance) => !accountId || balance.account_id === accountId)
    .map((balance) => {
      const debits = (pending.get(balance.currency) || []).filter((row) => row.account_id === balance.account_id);
      const pendingUnits = sumUnits(debits.map((row) => row.amount));
      return {
        accountId: balance.account_id,
        currency: balance.currency,
        balance: balance.amount,
        pending: pendingUnits,
        available: toUnits(balance.amount) - pendingUnits,
        updatedAt: balance.updated_at,
      };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency));
}

export function isDuplicateKey(error: unknown): boolean {
  return error instanceof CcError && [error.code || '', ...error.codes].some((code) => /duplicate|already_(exists|used|taken)/.test(code));
}

/**
 * Sends a keyed create once. If the answer is lost (timeout, 5xx) or the key was already used, the
 * key is looked up instead, so a retry can never move money twice.
 */
export async function createOnce<T>(create: () => Promise<T>, lookup: () => Promise<T | undefined>): Promise<{ row: T; recovered: boolean }> {
  try {
    return { row: await create(), recovered: false };
  } catch (error) {
    if (!(error instanceof CcError) || !(error.uncertain || isDuplicateKey(error))) throw error;
    const row = await lookup().catch(() => undefined);
    if (row) return { row, recovered: true };
    throw error;
  }
}

// unique_request_id is not a documented transfers/find filter, so the match is checked on the rows too.
export const findTransferByKey = async (key: string) =>
  (await findTransfers({ unique_request_id: key, ...NEWEST_FIRST, per_page: PER_PAGE })).rows.find((row) => isTransferFor(row, key));
export const isTransferFor = (row: Transfer, key: string) => row.unique_request_id === key || row.reason === key;
export const findPaymentByKey = async (key: string) => (await findPayments({ unique_request_id: key, with_deleted: true })).rows[0];

/** Client-side paging for lists that are loaded whole, shaped like Currencycloud's pagination. */
export function localPage<T>(rows: T[], page: number, perPage = PER_PAGE): Page<T> {
  const totalPages = Math.max(1, Math.ceil(rows.length / perPage));
  const current = Math.min(Math.max(page, 1), totalPages);
  return {
    rows: rows.slice((current - 1) * perPage, current * perPage),
    pagination: {
      total_entries: rows.length,
      total_pages: totalPages,
      current_page: current,
      per_page: perPage,
      previous_page: current > 1 ? current - 1 : -1,
      next_page: current < totalPages ? current + 1 : -1,
    },
  };
}

/** Funding rail for the demo inbound emulator, from the receiving instruction that was picked. */
export function railFor(row: FundingAccount): string {
  if (row.currency === 'USD') return row.routing_code_type === 'wire_routing_number' ? 'WIRE' : 'ACH';
  return { EUR: 'SEPA', GBP: 'FPS', CAD: 'EFT' }[row.currency] || '';
}
