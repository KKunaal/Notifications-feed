import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedSources, sourcePage } from '../pages/FeedPage';
import { apiLog, ccCall, CcError } from './api';
import { createOnce, isDuplicateKey, localPage, railFor } from './cc';
import { MergedFeed, type FeedSource } from './feed';
import { isSweepKey, keyCategory, providerKey, sweepKey, transferKey, uuid } from './keys';
import { formatAmount, fromUnits, isAmount, sumUnits, toUnits } from './money';
import { isNewSince, isRead, loadReadState, markAllRead, markRead, parseNotification, READ_STATE_KEY, saveReadState, unreadCount, type ReadState } from './notifications';
import { cloneParams, homePayees, recordFor, resolveHomePayee } from './payee';
import { uetrFromMessage } from './swift';
import type { Beneficiary, FundingAccount, Page } from './types';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  apiLog.clear();
});

function page<T>(rows: T[], current = 1, total = 1): Page<T> {
  return {
    rows,
    pagination: {
      total_entries: rows.length,
      total_pages: total,
      current_page: current,
      per_page: 25,
      previous_page: current > 1 ? current - 1 : -1,
      next_page: current < total ? current + 1 : -1,
    },
  };
}

function envelope(data: unknown, status = 200, ok = status < 400) {
  return new Response(JSON.stringify({ ok, status, durationMs: 12, at: '2026-01-01T00:00:00.000Z', data }), { status: 200 });
}

describe('money', () => {
  it('parses decimals exactly', () => {
    expect(toUnits('1.5')).toBe(1500n);
    expect(toUnits('.5')).toBe(500n);
    expect(toUnits('-0.005')).toBe(-5n);
    expect(toUnits('abc')).toBe(0n);
    expect(toUnits('')).toBe(0n);
    expect(sumUnits(['0.1', '0.2'])).toBe(toUnits('0.3'));
  });

  it('formats amounts', () => {
    expect(fromUnits(1500n)).toBe('1.50');
    expect(fromUnits(1505n)).toBe('1.505');
    expect(fromUnits(-5n)).toBe('-0.005');
    expect(formatAmount('1234567.5')).toBe('1,234,567.50');
    expect(formatAmount('-1000')).toBe('-1,000.00');
    expect(formatAmount(null)).toBe('—');
  });

  it('accepts only positive two-decimal amounts', () => {
    expect(isAmount('10')).toBe(true);
    expect(isAmount(' 5.5 ')).toBe(true);
    expect(isAmount('10.123')).toBe(false);
    expect(isAmount('0')).toBe(false);
    expect(isAmount('-1')).toBe(false);
  });
});

describe('keys', () => {
  it('builds CBC provider keys within 49 characters', () => {
    expect(() => providerKey('acct', 'X'.repeat(41))).toThrow(/at most 49/);
    const transfer = transferKey('th');
    expect(transfer).toMatch(/^cbc_th_TR-\d{14}-[A-Z2-9]{4}$/);
    expect(transfer.length).toBeLessThanOrEqual(49);
    expect(keyCategory(transferKey('adj'))).toBe('Adjustment');
  });

  it('recognises sweep keys', () => {
    const key = sweepKey('USD');
    expect(key.startsWith('cbc_st_HS-USD-')).toBe(true);
    expect(isSweepKey(key)).toBe(true);
    expect(keyCategory(key)).toBe('Settlement');
    expect(isSweepKey('cbc_th_TR-1')).toBe(false);
    expect(isSweepKey(null)).toBe(false);
    expect(keyCategory('random')).toBeNull();
  });

  it('makes v4 UUIDs with or without crypto.randomUUID', () => {
    const v4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(uuid()).toMatch(v4);
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) });
    const fallback = uuid();
    expect(fallback).toMatch(v4);
    expect(fallback).not.toBe(uuid());
  });
});

describe('MergedFeed', () => {
  type Item = { key: string; ts: number };
  const source = (id: string, pages: number[][], calls: number[] = []): FeedSource<Item> => ({
    id,
    fetchPage: async (number) => {
      calls.push(number);
      const rows = pages[number - 1] || [];
      return {
        items: rows.map((ts) => ({ key: `${id}:${ts}`, ts })),
        hasMore: number < pages.length,
        oldestTs: rows.length ? Math.min(...rows) : null,
      };
    },
  });

  it('merges newest first without skipping older rows of another source', async () => {
    const feed = new MergedFeed([source('a', [[100, 90], [80, 70]]), source('b', [[95], [60]])], 3);
    await feed.loadMore();
    expect(feed.items.map((item) => item.ts)).toEqual([100, 95, 90]);
    expect(feed.done).toBe(false);
    await feed.loadMore();
    expect(feed.items.map((item) => item.ts)).toEqual([100, 95, 90, 80, 70, 60]);
    expect(feed.done).toBe(true);
  });

  it('removes duplicates across sources', async () => {
    const shared = { id: 'x', fetchPage: async () => ({ items: [{ key: 'tr:1', ts: 5 }], hasMore: false, oldestTs: 5 }) };
    const feed = new MergedFeed<Item>([shared, { ...shared, id: 'y' }], 10);
    await feed.loadMore();
    expect(feed.items).toHaveLength(1);
  });

  it('queues overlapping loads so no page is fetched twice or skipped', async () => {
    const calls: number[] = [];
    const feed = new MergedFeed([source('a', [[10], [9], [8], [7]], calls)], 1);
    await Promise.all([feed.loadMore(), feed.loadMore(), feed.loadMore()]);
    expect(calls).toEqual([1, 2, 3]);
    expect(feed.items.map((item) => item.ts)).toEqual([10, 9, 8]);
  });
});

describe('event feed sources', () => {
  const context = { houseId: 'house', inboundScope: { scope: 'all' } };

  it('picks sources per filter', () => {
    expect(feedSources('', '', context).sources.map((s) => s.id)).toEqual(['inbound', 'transfer-0', 'sweep']);
    const merchant = feedSources('', 'm1', { houseId: 'house', inboundScope: null });
    expect(merchant.sources.map((s) => s.id)).toEqual(['transfer-0', 'transfer-1']);
    expect(merchant.notes[0]).toMatch(/no contact/);
    expect(feedSources('sweep', 'm1', context).sources).toHaveLength(0);
    expect(feedSources('sweep', 'm1', context).notes[0]).toMatch(/house account/);
    expect(feedSources('sweep', 'house', context).sources.map((s) => s.id)).toEqual(['sweep']);
  });

  it('keeps the time watermark from rows the mapper drops', () => {
    const result = sourcePage(page([{ created_at: '2026-01-02T00:00:00Z' }, { created_at: '2026-01-01T00:00:00Z' }], 1, 2), () => null);
    expect(result.items).toEqual([]);
    expect(result.oldestTs).toBe(Date.parse('2026-01-01T00:00:00Z'));
    expect(result.hasMore).toBe(true);
  });

  it('lists only sweep payouts, including cancelled ones', async () => {
    const fetchMock = vi.fn(async () =>
      envelope({
        payments: [
          { id: 'p1', created_at: '2026-01-02T00:00:00Z', unique_request_id: 'cbc_st_HS-USD-20260102-ABCDEF', amount: '10', currency: 'USD', status: 'released', short_reference: 'P1' },
          { id: 'p2', created_at: '2026-01-01T00:00:00Z', unique_request_id: 'other', amount: '5', currency: 'USD', status: 'new', short_reference: 'P2' },
        ],
        pagination: page([]).pagination,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const sweep = feedSources('sweep', '', context).sources[0];
    const result = await sweep.fetchPage(1);
    expect(result.items.map((item) => item.key)).toEqual(['sw:p1']);
    expect(result.oldestTs).toBe(Date.parse('2026-01-01T00:00:00Z'));
    const sent = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(sent).toMatchObject({ method: 'GET', path: '/v2/payments/find', params: { with_deleted: true, order_asc_desc: 'desc', page: 1 } });
  });
});

describe('ccCall', () => {
  it('returns data and logs the call without empty params', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => envelope({ id: 'x' })));
    await expect(ccCall('GET', '/v2/accounts/current', { a: '1', b: '', c: undefined, d: null })).resolves.toEqual({ id: 'x' });
    const [entry] = apiLog.snapshot();
    expect(entry).toMatchObject({ method: 'GET', path: '/v2/accounts/current', params: { a: '1' }, status: 200, durationMs: 12, ok: true });
  });

  it('raises Currencycloud errors with their codes', async () => {
    const data = { error_code: 'transfer_create_failed', error_messages: { amount: [{ code: 'amount_too_large', message: 'is too large' }] } };
    vi.stubGlobal('fetch', vi.fn(async () => envelope(data, 400)));
    const error = (await ccCall('POST', '/v2/transfers/create').catch((caught: unknown) => caught)) as CcError;
    expect(error).toBeInstanceOf(CcError);
    expect(error.message).toBe('amount: is too large');
    expect(error.has('amount_too_large')).toBe(true);
    expect(error.uncertain).toBe(false);
  });

  it('marks an unreachable server as an uncertain outcome', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    const error = (await ccCall('POST', '/v2/transfers/create').catch((caught: unknown) => caught)) as CcError;
    expect(error).toBeInstanceOf(CcError);
    expect(error.uncertain).toBe(true);
    expect(apiLog.snapshot()[0].error).toBe('Console server unreachable');
  });
});

describe('createOnce', () => {
  const duplicate = new CcError('dup', 400, { error_code: 'x', error_messages: { unique_request_id: [{ code: 'duplicate_unique_request_id' }] } });

  it('returns the created row', async () => {
    await expect(createOnce(async () => 'row', async () => 'other')).resolves.toEqual({ row: 'row', recovered: false });
  });

  it('looks the key up after an uncertain or duplicate answer', async () => {
    await expect(createOnce(() => Promise.reject(new CcError('timeout', 0, null)), async () => 'found')).resolves.toEqual({ row: 'found', recovered: true });
    await expect(createOnce(() => Promise.reject(duplicate), async () => 'found')).resolves.toEqual({ row: 'found', recovered: true });
    expect(isDuplicateKey(new CcError('dup', 400, { error_code: 'duplicate_request' }))).toBe(true);
  });

  it('rethrows real rejections without a lookup', async () => {
    const lookup = vi.fn(async () => 'found');
    const rejection = new CcError('insufficient', 400, { error_code: 'insufficient_funds' });
    await expect(createOnce(() => Promise.reject(rejection), lookup)).rejects.toBe(rejection);
    expect(lookup).not.toHaveBeenCalled();
    const lost = new CcError('timeout', 504, null);
    await expect(createOnce(() => Promise.reject(lost), async () => undefined)).rejects.toBe(lost);
  });
});

describe('cc helpers', () => {
  it('pages local rows like Currencycloud', () => {
    const rows = Array.from({ length: 30 }, (_, index) => index + 1);
    const second = localPage(rows, 2);
    expect(second.rows).toEqual([26, 27, 28, 29, 30]);
    expect(second.pagination).toMatchObject({ current_page: 2, total_pages: 2, previous_page: 1, next_page: -1, total_entries: 30 });
    expect(localPage(rows, 99).pagination.current_page).toBe(2);
    expect(localPage([], 1).pagination).toMatchObject({ total_pages: 1, next_page: -1 });
  });

  it('chooses the demo funding rail', () => {
    const row = (currency: string, routing_code_type: string | null) => ({ currency, routing_code_type }) as FundingAccount;
    expect(railFor(row('USD', 'ach_routing_number'))).toBe('ACH');
    expect(railFor(row('USD', 'wire_routing_number'))).toBe('WIRE');
    expect(railFor(row('EUR', null))).toBe('SEPA');
    expect(railFor(row('JPY', null))).toBe('');
  });
});

describe('notifications', () => {
  const message = (type: string, body: Record<string, unknown>) => JSON.stringify({ header: { notification_type: type }, body });

  it('describes inbound funds, transfers and unknown messages', () => {
    const inbound = parseNotification(message('pending_cash_manager_transaction_notification', { related_entity_type: 'inbound_funds', amount: '1250', currency: 'USD', related_entity_short_reference: 'IF-1' }));
    expect(inbound).toMatchObject({ title: 'Inbound funds pending credit', tone: 'warning', category: 'inbound' });
    expect(inbound.detail).toContain('1,250.00 USD');
    expect(parseNotification(message('transfer_completed_notification', { short_reference: 'BT-1' }))).toMatchObject({ title: 'Transfer completed', category: 'transfer' });
    expect(parseNotification('not json')).toMatchObject({ title: 'Notification', category: 'other' });
  });

  it('tracks read and new state', () => {
    const entries = [
      { id: 'n3', time: '2026-01-03T00:00:00Z' },
      { id: 'n2', time: '2026-01-02T00:00:00Z' },
      { id: 'n1', time: '2026-01-01T00:00:00Z' },
    ];
    let state: ReadState = { readIds: [], readAllAt: null, lastOpenedAt: null };
    expect(unreadCount(entries, state)).toBe(3);
    state = markRead(state, 'n2');
    expect(isRead(entries[1], state)).toBe(true);
    expect(unreadCount(entries, state)).toBe(2);
    state = markAllRead(state, entries);
    expect(unreadCount(entries, state)).toBe(0);
    expect(unreadCount([{ id: 'n4', time: '2026-01-04T00:00:00Z' }, ...entries], state)).toBe(1);
    expect(isNewSince(entries[2], null)).toBe(true);
    expect(isNewSince(entries[2], entries[1].time)).toBe(false);
  });

  it('persists read state and survives bad storage', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    } as Storage;
    expect(loadReadState(storage)).toEqual({ readIds: [], readAllAt: null, lastOpenedAt: null });
    saveReadState({ readIds: ['a'], readAllAt: null, lastOpenedAt: '2026-01-01T00:00:00Z' }, storage);
    expect(loadReadState(storage).readIds).toEqual(['a']);
    data.set(READ_STATE_KEY, '{broken');
    expect(loadReadState(storage).readIds).toEqual([]);
  });
});

describe('uetrFromMessage', () => {
  const uetr = 'E3A2C1D4-1B2C-4D5E-8F90-123456789ABC';

  it('reads field 121 of an MT103 and the UETR element of pacs.008', () => {
    expect(uetrFromMessage(`{1:F01}{3:{108:REF}{121:${uetr}}}{4:\n:20:X\n-}`, 'MT103')).toBe(uetr.toLowerCase());
    expect(uetrFromMessage(`<Document><PmtId><UETR>${uetr}</UETR></PmtId></Document>`, 'pacs.008.001.08')).toBe(uetr.toLowerCase());
    expect(uetrFromMessage('{3:{108:REF}}', 'MT103')).toBeNull();
    expect(uetrFromMessage(null)).toBeNull();
  });
});

function payee(fields: Partial<Beneficiary>): Beneficiary {
  return {
    id: fields.id || `id-${Math.random()}`,
    name: 'PhonePe India Settlement EUR',
    bank_account_holder_name: 'PhonePe Private Limited',
    beneficiary_company_name: 'PhonePe Private Limited',
    beneficiary_country: 'IN',
    bank_country: 'IN',
    bank_name: 'HDFC BANK LIMITED',
    currency: 'EUR',
    account_number: '50200012345678',
    iban: null,
    bic_swift: 'HDFCINBBXXX',
    payment_types: ['priority'],
    default_beneficiary: 'false',
    beneficiary_external_reference: null,
    created_at: '2024-01-01T00:00:00+00:00',
    ...fields,
  };
}

describe('home payee', () => {
  it('treats records of one India account in several currencies as one payee', () => {
    const eur = payee({ id: 'eur', default_beneficiary: 'true' });
    const usd = payee({ id: 'usd', currency: 'USD', name: 'PhonePe India Settlement USD', account_number: '5020 0012 345678' });
    const de = payee({ id: 'de', bank_country: 'DE', account_number: '1' });
    const { payee: home, options } = resolveHomePayee([usd, de, eur]);
    expect(options).toHaveLength(1);
    expect(home?.primary.id).toBe('eur');
    expect(recordFor(home!, 'USD')?.id).toBe('usd');
    expect(recordFor(home!, 'GBP')).toBeUndefined();
  });

  it('needs a choice when several India accounts have no default, and follows the latest default', () => {
    const a = payee({ id: 'a' });
    const b = payee({ id: 'b', account_number: '999' });
    expect(resolveHomePayee([a, b]).payee).toBeUndefined();
    const picked = resolveHomePayee([
      { ...a, default_beneficiary: 'true', updated_at: '2024-02-01T00:00:00+00:00' },
      { ...b, currency: 'USD', default_beneficiary: 'true', updated_at: '2024-03-01T00:00:00+00:00' },
    ]);
    expect(picked.payee?.records[0].id).toBe('b');
    expect(homePayees([])).toEqual([]);
  });

  it('copies the bank details into another currency', () => {
    const params = cloneParams(payee({ beneficiary_address: ['Tower 1'], routing_code_type_1: null }), 'USD');
    expect(params).toMatchObject({
      name: 'PhonePe India Settlement USD',
      currency: 'USD',
      bank_country: 'IN',
      account_number: '50200012345678',
      bic_swift: 'HDFCINBBXXX',
      beneficiary_address: 'Tower 1',
      payment_types: ['priority'],
      default_beneficiary: true,
    });
    expect(params).not.toHaveProperty('iban');
    const unnamed = cloneParams(payee({ name: null }), 'GBP');
    expect(unnamed).not.toHaveProperty('name');
    expect(unnamed).toMatchObject({ currency: 'GBP', bank_account_holder_name: 'PhonePe Private Limited' });
    expect(params).not.toHaveProperty('routing_code_type_1');
  });
});
