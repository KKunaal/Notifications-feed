import fs from 'node:fs/promises';
import path from 'node:path';
import { getConfig } from './config.js';

const MASK = '[redacted]';
const SECRET = /token|password|api[_-]?key|authorization|report_url/i;
const PRIVATE = new RegExp(
  'login_id|email|phone|address|street|city|postal|postcode|birth|name|account_number|' +
    'routing_code(?!_type)|iban|clabe|identification_value|params|website|account_holder|mobile_number',
  'i',
);

// Same masking as the terminal lab: secrets always, personal and bank details in the journal.
export function redact(value, secrets = [], { privateFields = true } = {}) {
  if (Array.isArray(value)) return value.map((item) => redact(item, secrets, { privateFields }));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SECRET.test(key) || (privateFields && PRIVATE.test(key)) ? MASK : redact(item, secrets, { privateFields }),
      ]),
    );
  }
  if (typeof value === 'string') {
    return secrets.reduce((text, secret) => (secret ? text.split(secret).join(MASK) : text), value);
  }
  return value;
}

let warned = false;

export async function journal(entry, secrets = []) {
  const { logDir } = getConfig();
  if (!logDir) return;
  const safe = redact(entry, secrets);
  if (safe.path?.endsWith('/submission_info') && safe.response && typeof safe.response === 'object') {
    safe.response = { ...safe.response, message: MASK };
  }
  try {
    await fs.mkdir(logDir, { recursive: true, mode: 0o700 });
    const file = path.join(logDir, `cc-${new Date().toISOString().slice(0, 10)}.jsonl`);
    await fs.appendFile(file, `${JSON.stringify(safe)}\n`, { mode: 0o600 });
  } catch (error) {
    if (!warned) console.warn('[journal] could not write API journal:', error.message);
    warned = true;
  }
}
