const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

// Every Currencycloud call the console makes. Anything else is refused by the proxy.
const RULES = [
  ['GET', '/v2/accounts/current'],
  ['POST', '/v2/accounts/find'],
  ['POST', '/v2/accounts/create', { idempotent: true }],
  ['GET', `/v2/accounts/${UUID}`],
  ['GET', '/v2/contacts/current'],
  ['POST', '/v2/contacts/find'],
  ['POST', '/v2/contacts/create', { idempotent: true }],
  ['GET', '/v2/balances/find'],
  ['GET', '/v2/balances/[A-Z]{3}'],
  ['GET', '/v2/funding_accounts/find'],
  ['GET', '/v2/transactions/find'],
  ['GET', `/v2/transactions/${UUID}`],
  ['GET', `/v2/funding_transactions/${UUID}`],
  ['PUT', `/v2/collections_screening/${UUID}/complete`],
  ['POST', '/v2/demo/funding/create'],
  ['POST', '/v2/transfers/create'],
  ['GET', '/v2/transfers/find'],
  ['GET', `/v2/transfers/${UUID}`],
  ['POST', '/v2/beneficiaries/find'],
  ['POST', '/v2/beneficiaries/create'],
  ['GET', `/v2/beneficiaries/${UUID}`],
  ['POST', `/v2/beneficiaries/${UUID}`],
  ['POST', '/v2/payments/create'],
  ['GET', '/v2/payments/find'],
  ['GET', `/v2/payments/${UUID}`],
  ['POST', `/v2/payments/${UUID}/delete`],
  ['GET', `/v2/payments/${UUID}/tracking_info`],
  ['GET', `/v2/payments/${UUID}/submission_info`],
].map(([method, pattern, options = {}]) => ({ method, regex: new RegExp(`^${pattern}$`), ...options }));

export function matchOperation(method, path) {
  if (typeof method !== 'string' || typeof path !== 'string') return null;
  return RULES.find((rule) => rule.method === method && rule.regex.test(path)) || null;
}

const PARAM_NAME = /^[a-z][a-z0-9_]*(\[\])?$/;

export function validateParams(params) {
  if (params === undefined || params === null) return {};
  if (typeof params !== 'object' || Array.isArray(params)) throw new Error('params must be an object');
  const clean = {};
  for (const [name, value] of Object.entries(params)) {
    if (!PARAM_NAME.test(name)) throw new Error(`Invalid parameter name: ${name}`);
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (!value.every((item) => ['string', 'number', 'boolean'].includes(typeof item))) {
        throw new Error(`Invalid array value for ${name}`);
      }
      clean[name] = value.map(String);
    } else if (['string', 'number', 'boolean'].includes(typeof value)) {
      clean[name] = String(value);
    } else {
      throw new Error(`Invalid value for ${name}`);
    }
  }
  return clean;
}
