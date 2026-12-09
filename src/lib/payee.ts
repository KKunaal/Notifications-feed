import type { Params } from './cc';
import type { Beneficiary } from './types';

export const HOME_COUNTRY = 'IN';

/**
 * One India settlement account. Currencycloud keeps one beneficiary record per currency, so the same
 * payee can show up as several records that share the bank account.
 */
export type HomePayee = { account: string; primary: Beneficiary; records: Beneficiary[] };

export const isDefault = (payee: Beneficiary) => String(payee.default_beneficiary) === 'true';

export const payeeAccount = (payee: Beneficiary) =>
  `${payee.bank_country}:${(payee.account_number || payee.iban || payee.id).replace(/\s+/g, '').toUpperCase()}`;

const newest = (a: Beneficiary, b: Beneficiary) => (b.updated_at || b.created_at).localeCompare(a.updated_at || a.created_at);

/** India payees grouped by bank account. The primary record is the default one, else the oldest. */
export function homePayees(payees: Beneficiary[]): HomePayee[] {
  const groups = new Map<string, Beneficiary[]>();
  for (const payee of payees) {
    if (payee.bank_country !== HOME_COUNTRY) continue;
    const account = payeeAccount(payee);
    groups.set(account, [...(groups.get(account) || []), payee]);
  }
  return [...groups].map(([account, records]) => {
    const sorted = [...records].sort((a, b) => a.created_at.localeCompare(b.created_at));
    return { account, records: sorted, primary: sorted.find(isDefault) || sorted[0] };
  });
}

/**
 * The single India payee every sweep goes to: the only one, else the one holding a default record
 * (the most recently updated wins). Several accounts and no default means someone has to choose.
 */
export function resolveHomePayee(payees: Beneficiary[]): { payee?: HomePayee; options: HomePayee[] } {
  const options = homePayees(payees);
  if (options.length <= 1) return { payee: options[0], options };
  const latestDefault = payees.filter((payee) => payee.bank_country === HOME_COUNTRY && isDefault(payee)).sort(newest)[0];
  return { payee: latestDefault && options.find((option) => option.account === payeeAccount(latestDefault)), options };
}

/** The payee's record in a currency; the default one if there are several. */
export function recordFor(payee: HomePayee, currency: string) {
  const records = payee.records.filter((record) => record.currency === currency);
  return records.find(isDefault) || records[0];
}

export const beneficiaryLabel = (payee: Beneficiary) =>
  payee.name || payee.bank_account_holder_name || payee.beneficiary_company_name || 'Unnamed payee';

export const payeeName = (payee: HomePayee) => payee.primary.bank_account_holder_name || beneficiaryLabel(payee.primary);

/** POST /v2/beneficiaries/create params that register the same bank account in another currency. */
export function cloneParams(source: Beneficiary, currency: string): Params {
  const first = (value: string[] | string | null | undefined) => (Array.isArray(value) ? value[0] : value);
  const params: Params = {
    // `name` is deprecated and may be null; only carry a nickname over when there is one.
    name: source.name ? source.name.replace(new RegExp(`\\b${source.currency}\\b`), currency) : undefined,
    bank_account_holder_name: source.bank_account_holder_name,
    bank_country: source.bank_country,
    currency,
    beneficiary_address: first(source.beneficiary_address),
    beneficiary_country: source.beneficiary_country,
    beneficiary_city: source.beneficiary_city,
    beneficiary_postcode: source.beneficiary_postcode,
    beneficiary_state_or_province: source.beneficiary_state_or_province,
    beneficiary_entity_type: source.beneficiary_entity_type,
    beneficiary_company_name: source.beneficiary_company_name,
    beneficiary_first_name: source.beneficiary_first_name,
    beneficiary_last_name: source.beneficiary_last_name,
    beneficiary_date_of_birth: source.beneficiary_date_of_birth,
    beneficiary_identification_type: source.beneficiary_identification_type,
    beneficiary_identification_value: source.beneficiary_identification_value,
    account_number: source.account_number,
    iban: source.iban,
    bic_swift: source.bic_swift,
    routing_code_type_1: source.routing_code_type_1,
    routing_code_value_1: source.routing_code_value_1,
    routing_code_type_2: source.routing_code_type_2,
    routing_code_value_2: source.routing_code_value_2,
    bank_name: source.bank_name,
    bank_address: first(source.bank_address),
    bank_account_type: source.bank_account_type,
    payment_types: source.payment_types?.length ? source.payment_types : ['priority'],
    default_beneficiary: true,
  };
  return Object.fromEntries(Object.entries(params).filter(([, value]) => value !== null && value !== undefined && value !== ''));
}
