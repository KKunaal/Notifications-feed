// End-to-end run: fake Currencycloud + the built console server + headless Chrome.
//   npm run build && npm run e2e            (add -- --headed to watch it)
// Screenshots are written to test-artifacts/. Never points at the real Currencycloud.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { FAKE_LOGIN, startFakeCc } from './fake-cc.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifacts = path.join(root, 'test-artifacts');
const headed = process.argv.includes('--headed');
const CHROME = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: '/usr/bin/google-chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
};
// Status changes arrive via polling (bell every 15 s, pages every 6-10 s).
const SETTLE_MS = 30000;

if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  console.error('dist/ is missing. Run `npm run build` first.');
  process.exit(1);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, child) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Console server exited with code ${child.exitCode}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`Console server did not start at ${url}`);
}

async function launchChrome() {
  try {
    return await chromium.launch({ channel: 'chrome', headless: !headed });
  } catch (first) {
    const executablePath = process.env.CHROME_PATH || CHROME[process.platform];
    if (!executablePath || !fs.existsSync(executablePath)) throw first;
    return chromium.launch({ executablePath, headless: !headed });
  }
}

// <label class="field"><span class="field-label">Label</span><select|input/></label>
const field = (scope, label) => scope.locator(`label.field:has(> span.field-label:text-is("${label}"))`).locator('select, input').first();
const toast = (page, title) => page.locator('.toast', { has: page.locator(`strong:text-is("${title}")`) }).last();
const row = (scope, ...texts) => texts.reduce((locator, text) => locator.filter({ hasText: text }), scope.locator('tbody tr'));
const visible = (locator, timeout = 10000) => locator.first().waitFor({ state: 'visible', timeout });
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function toastReference(page, title) {
  const item = toast(page, title);
  await visible(item);
  const detail = (await item.locator('p').textContent()) || '';
  await item.getByRole('button', { name: 'Dismiss' }).click();
  return detail.split(' · ')[0].trim();
}

fs.rmSync(artifacts, { recursive: true, force: true });
fs.mkdirSync(artifacts, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-e2e-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const fake = await startFakeCc({ port: 0, notifyUrl: `${base}/api/notifications`, tracking: true });

const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', CC_BASE_URL: fake.url, CC_LOG_DIR: '', NOTIFICATIONS_FILE: path.join(tmp, 'notifications.json') };
for (const key of ['VERCEL', 'SESSION_SECRET', 'FEED_TOKEN', 'FEED_REPO', 'CC_WEBHOOK_SECRET']) delete env[key];
const server = spawn(process.execPath, ['server/serve.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (chunk) => (serverLog += chunk));
server.stderr.on('data', (chunk) => (serverLog += chunk));

const ids = Object.fromEntries(fake.state.accounts.map((account) => [account.account_name, account.id]));
const problems = [];
let browser;
let page;
let shots = 0;
let failed = false;

const settleFrames = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function shot(name, fullPage = true) {
  shots += 1;
  await page.screenshot({ path: path.join(artifacts, `${String(shots).padStart(2, '0')}-${name}.png`), fullPage, animations: 'disabled' });
}

async function step(name, fn) {
  const started = Date.now();
  try {
    await fn();
    console.log(`  ✓ ${name}  (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch (error) {
    console.log(`  ✗ ${name}`);
    await page?.screenshot({ path: path.join(artifacts, `FAILED-${slug(name)}.png`), fullPage: true }).catch(() => {});
    throw error;
  }
}

async function go(label) {
  await page.locator('.sidebar').getByRole('link', { name: label }).click();
  await visible(page.locator('.topbar h1', { hasText: label === 'API log' ? 'API log' : label }));
}

try {
  await waitForServer(`${base}/api/session`, server);
  browser = await launchChrome();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  console.log(`Console ${base}  ·  fake Currencycloud ${fake.url}`);

  await step('Login page shows the open notification bell', async () => {
    await page.goto(base);
    await visible(page.locator('input[name=loginId]'));
    await visible(page.getByRole('button', { name: /^Notifications:/ }));
    await shot('login');
  });

  await step('Wrong API key is refused', async () => {
    await page.locator('input[name=loginId]').fill(FAKE_LOGIN.loginId);
    await page.locator('input[name=apiKey]').fill('b'.repeat(64));
    await page.getByRole('button', { name: 'Sign in' }).click();
    await visible(page.locator('.notice', { hasText: 'Sign in failed' }));
  });

  await step('Sign in', async () => {
    await page.locator('input[name=apiKey]').fill(FAKE_LOGIN.apiKey);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await visible(page.locator('.sidebar'));
    await visible(row(page, 'Demo Textiles'));
  });

  await step('Accounts: list and create a merchant sub-account', async () => {
    await visible(row(page, 'Spice Exports'));
    await shot('accounts');
    await page.getByRole('button', { name: 'New merchant sub-account' }).click();
    const dialog = page.getByRole('dialog');
    await field(dialog, 'Legal name').fill('E2E Handlooms Pvt Ltd');
    await shot('accounts-create-form', false);
    await dialog.getByRole('button', { name: 'Create sub-account' }).click();
    await visible(dialog.getByRole('button', { name: 'Done' }), 15000);
    await shot('accounts-create-done', false);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await visible(row(page, 'E2E Handlooms Pvt Ltd'));
  });

  await step('Balances: house and merchant balances', async () => {
    await go('Balances');
    await visible(page.getByText('1,250.00'));
    await visible(row(page, 'Demo Textiles', 'USD'));
    await shot('balances');
  });

  let acceptedAmount = '150.00';
  await step('Inbound funds: simulate, then accept a pending fund', async () => {
    await go('Inbound funds');
    await page.getByRole('button', { name: 'Simulate inbound (demo)' }).click();
    const dialog = page.getByRole('dialog', { name: 'Simulate inbound funds' });
    await field(dialog, 'Receiving account').selectOption(ids['Spice Exports']);
    await field(dialog, 'Amount').fill(acceptedAmount);
    await shot('inbound-simulate', false);
    await dialog.getByRole('button', { name: 'Send test funds' }).click();
    const reference = await toastReference(page, 'Inbound funds simulated');
    const pending = row(page, reference, 'Pending credit');
    await visible(pending, SETTLE_MS);
    await shot('inbound-pending');
    await pending.getByRole('button', { name: 'Accept' }).click();
    const confirm = page.getByRole('dialog', { name: 'Accept inbound funds?' });
    await confirm.getByRole('button', { name: 'Accept and credit' }).click();
    await visible(toast(page, 'Accepted'));
    await visible(row(page, reference, 'Credited'), SETTLE_MS);
  });

  await step('Inbound funds: reject a pending fund', async () => {
    await page.getByRole('button', { name: 'Simulate inbound (demo)' }).click();
    const dialog = page.getByRole('dialog', { name: 'Simulate inbound funds' });
    await field(dialog, 'Receiving account').selectOption(ids['Demo Textiles']);
    await field(dialog, 'Amount').fill('75.00');
    await dialog.getByRole('button', { name: 'Send test funds' }).click();
    const reference = await toastReference(page, 'Inbound funds simulated');
    const pending = row(page, reference, 'Pending credit');
    await visible(pending, SETTLE_MS);
    await pending.getByRole('button', { name: 'Reject' }).click();
    const confirm = page.getByRole('dialog', { name: 'Reject inbound funds?' });
    await confirm.getByRole('button', { name: 'Reject and return' }).click();
    await visible(row(page, reference, 'Rejected'), SETTLE_MS);
  });

  await step('Inbound funds: filter by merchant', async () => {
    await field(page.locator('.card').first(), 'Account').selectOption(ids['Spice Exports']);
    await visible(row(page, 'Spice Exports', 'Credited'));
    const accounts = await page.locator('tbody tr:not(.row-detail) td:nth-child(4)').allTextContents();
    if (!accounts.length || accounts.some((name) => name !== 'Spice Exports')) throw new Error(`Filter leaked rows: ${accounts.join(', ')}`);
    await row(page, 'Spice Exports').first().getByRole('button', { name: 'Show sender details' }).click();
    await visible(page.locator('.row-detail').getByText('Acme Imports Inc'));
    await shot('inbound-filtered');
  });

  let sweepRef;
  await step('Home sweep: every currency goes to the same India payee', async () => {
    await go('Home sweep');
    const card = page.locator('.card').first();
    const banner = card.getByLabel('Home payee');
    await visible(banner.getByText('PhonePe Private Limited'));
    if ((await card.locator('.payee-banner').count()) !== 1) throw new Error('The home payee is shown more than once');
    await visible(row(card, 'EUR', 'EUR ready'));
    await visible(row(card, 'GBP', 'Added on first sweep'));
    const usd = row(card, 'USD', 'Added on first sweep');
    await visible(usd);
    await visible(usd.getByText('1,250.00'));
    await shot('sweep-balances');
    await usd.getByRole('button', { name: 'Sweep', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Sweep USD home' });
    await visible(dialog.getByText('Registered first, same bank details'));
    await visible(dialog.getByText('PhonePe Private Limited'));
    await shot('sweep-confirm', false);
    await dialog.getByRole('button', { name: 'Sweep to home' }).click();
    await visible(page.locator('.toast').filter({ hasText: 'Home payee registered in USD' }));
    sweepRef = await toastReference(page, 'Home sweep created');
    await visible(row(card, 'USD', 'USD ready'));
    await visible(banner.getByText('USD', { exact: true }));
    if ((await card.locator('.payee-banner').count()) !== 1) throw new Error('USD registration created a second payee');
    await visible(row(page, sweepRef, 'PhonePe Private Limited'));
    await visible(row(page, sweepRef, 'Ready to send'));
    await visible(row(page, sweepRef, 'Released'), SETTLE_MS);
  });

  await step('Home sweep: SWIFT status with UETR', async () => {
    await row(page, sweepRef).getByRole('button', { name: 'SWIFT', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await visible(dialog.getByText('UETR'));
    await visible(dialog.getByText('In transit'), 15000);
    await shot('sweep-swift', false);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await shot('sweeps');
  });

  let topUpRef;
  await step('Balances: add demo funds with buyer details and track them until credited', async () => {
    await go('Balances');
    const addButtons = page.getByRole('button', { name: /Add funds/ });
    if ((await addButtons.count()) !== 1) throw new Error(`Expected one Add funds button, found ${await addButtons.count()}`);
    await addButtons.click();
    const dialog = page.getByRole('dialog', { name: 'Add funds (demo)' });
    await visible(dialog);
    if (await field(dialog, 'Merchant').locator(`option[value="${ids.Phonepe}"]`).count()) throw new Error('Add funds should list merchants only');
    if (await field(dialog, 'Outcome').count()) throw new Error('Add funds should not offer a reject outcome');
    await field(dialog, 'Merchant').selectOption(ids['Demo Textiles']);
    await field(dialog, 'Currency').selectOption('USD');
    await field(dialog, 'Amount').fill('40.00');
    await field(dialog, 'Buyer name').fill('Globex Buyer LLC');
    await field(dialog, 'Buyer country').fill('us');
    if ((await field(dialog, 'Buyer country').inputValue()) !== 'US') throw new Error('Buyer country should be upper-cased');
    await shot('balances-add-funds', false);
    await dialog.getByRole('button', { name: 'Add funds', exact: true }).click();
    const reference = await toastReference(page, 'Funds sent');
    const tracked = page.locator('.card').first();
    await visible(row(tracked, reference, 'Pending credit'), SETTLE_MS);
    await visible(tracked.getByText('Held for screening?'));
    await shot('balances-topup-pending');

    await tracked.getByRole('link', { name: 'Inbound funds' }).click();
    const pending = row(page, reference, 'Pending credit');
    await visible(pending, SETTLE_MS);
    await pending.getByRole('button', { name: 'Accept' }).click();
    await page.getByRole('dialog', { name: 'Accept inbound funds?' }).getByRole('button', { name: 'Accept and credit' }).click();
    await visible(row(page, reference, 'Credited'), SETTLE_MS);

    await go('Balances');
    await visible(row(page.locator('.card').first(), reference, 'Credited'), SETTLE_MS);
    await visible(row(page, 'Demo Textiles', 'USD', '540.00'));
    await shot('balances-topup-credited');
    topUpRef = reference;
  });

  let transferRef;
  await step('Inbound funds: move one credited fund to the house account', async () => {
    await go('Inbound funds');
    const fund = row(page, topUpRef, 'Credited');
    await visible(fund);
    await fund.getByRole('button', { name: 'Show sender details' }).click();
    await visible(page.locator('.row-detail').getByText('Globex Buyer LLC'));
    await fund.getByRole('button', { name: `Transfer ${topUpRef} to house` }).click();
    const dialog = page.getByRole('dialog', { name: 'Transfer to house' });
    await visible(dialog.getByText(topUpRef));
    await visible(dialog.getByText(`cbc_th_${topUpRef}`));
    await shot('inbound-to-house', false);
    await dialog.getByRole('button', { name: 'Transfer to house' }).click();
    transferRef = await toastReference(page, 'Transfer to house created');
    await visible(row(page, topUpRef, 'To house · Completed'), SETTLE_MS);
    if (await row(page, topUpRef).getByRole('button', { name: /to house/ }).count()) throw new Error('A moved fund should not offer a second transfer');
    await shot('inbound-moved');
  });

  await step('Balances: move part of a merchant balance to the house account', async () => {
    await go('Balances');
    const usd = row(page.locator('.card', { hasText: 'Merchant sub-account balances' }), 'Demo Textiles', 'USD');
    await visible(usd.getByText('500.00'));
    await usd.getByRole('button', { name: 'Transfer USD from Demo Textiles to house' }).click();
    const dialog = page.getByRole('dialog', { name: 'Transfer to house' });
    const amount = field(dialog, 'Amount (USD)');
    await page.waitForFunction(() => document.querySelector('[role=dialog] input[inputmode=decimal]')?.value === '500.00');
    await amount.fill('600.00');
    await visible(dialog.getByText('More than the available 500.00 USD.'));
    await amount.fill('25.00');
    await shot('balances-to-house', false);
    await dialog.getByRole('button', { name: 'Transfer to house' }).click();
    await visible(toast(page, 'Transfer to house created'));
    await visible(usd.locator('td:nth-child(5)').getByText('25.00'));
    await page.waitForFunction(
      () => {
        const merchants = [...document.querySelectorAll('table')].at(-1);
        const cells = [...merchants.querySelectorAll('tbody tr')].find((tr) => tr.textContent.includes('Demo Textiles'))?.querySelectorAll('td');
        return cells && cells[3].textContent.trim() === '475.00' && cells[4].textContent.trim() === '—';
      },
      null,
      { timeout: SETTLE_MS },
    );
    await shot('balances-moved');
  });

  await step('Event feed: everything, then filtered by type and merchant', async () => {
    await go('Event feed');
    await visible(row(page, transferRef));
    await visible(row(page, sweepRef));
    await visible(row(page, 'Inbound'));
    await shot('feed');
    const card = page.locator('.card').first();
    await field(card, 'Type').selectOption('sweep');
    await visible(row(page, sweepRef));
    if (await row(page, transferRef).count()) throw new Error('Transfer still listed under Home sweeps');
    await shot('feed-sweeps');
    await field(card, 'Type').selectOption('');
    await field(card, 'Account').selectOption(ids['Spice Exports']);
    await visible(row(page, 'Spice Exports'));
    if (await row(page, sweepRef).count()) throw new Error('House sweep listed under a merchant filter');
    await shot('feed-merchant');
  });

  await step('Notification bell: unread count, panel, mark all read', async () => {
    const bell = page.getByRole('button', { name: /^Notifications:/ });
    await page.waitForFunction(() => Number(document.querySelector('.bell-count')?.textContent || 0) > 0, null, { timeout: SETTLE_MS });
    await bell.click();
    const panel = page.getByRole('dialog', { name: 'Notifications' });
    await visible(panel.locator('.notif'));
    await shot('bell-open', false);
    await panel.locator('.notif-main').first().click();
    await visible(panel.locator('.notif-body'));
    await shot('bell-expanded', false);
    await panel.getByRole('button', { name: 'Mark all read' }).click();
    await page.locator('.bell-count').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    const label = await bell.getAttribute('aria-label');
    if (label !== 'Notifications: 0 unread') throw new Error(`Unexpected bell label: ${label}`);
  });

  await step('API log: calls with payload, timing and response', async () => {
    await go('API log');
    await visible(page.locator('tbody tr'));
    await page.getByRole('button', { name: 'Show payload and response' }).first().click();
    await visible(page.locator('.row-detail').getByText('Request payload'));
    await shot('api-log');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => window.scrollY > 0);
    const rail = await page.locator('.sidebar').boundingBox();
    if (!rail || rail.y !== 0 || rail.height !== 900) throw new Error(`Sidebar should stay pinned while scrolling: ${JSON.stringify(rail)}`);
    await shot('api-log-scrolled', false);
  });

  await step('Navigation: no Fund transfers tab', async () => {
    if (await page.locator('.sidebar').getByText('Fund transfers').count()) throw new Error('Fund transfers tab should be gone');
  });

  await step('Narrow screens: icon rail and single column', async () => {
    await go('Balances');
    await page.setViewportSize({ width: 900, height: 900 });
    await settleFrames();
    await shot('narrow-900', false);
    await page.setViewportSize({ width: 700, height: 900 });
    await settleFrames();
    await shot('narrow-700', false);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => window.scrollY > 0);
    await shot('narrow-700-bottom', false);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await step('Sign out returns to the login page', async () => {
    await page.locator('.sidebar').getByRole('button', { name: /Sign out/ }).click();
    await visible(page.locator('input[name=loginId]'));
    const status = await page.evaluate(async () => {
      const response = await fetch('/api/cc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ccx': '1' },
        body: JSON.stringify({ method: 'GET', path: '/v2/balances/find', params: {} }),
      });
      return response.status;
    });
    if (status !== 401) throw new Error(`Expected 401 after sign out, got ${status}`);
  });

  const unexpected = problems.filter((text) => !/status of 401/.test(text));
  if (unexpected.length) throw new Error(`Browser reported errors:\n  ${unexpected.join('\n  ')}`);
  console.log(`\nAll steps passed. ${shots} screenshots in ${path.relative(process.cwd(), artifacts) || '.'}/`);
} catch (error) {
  failed = true;
  console.error(`\n${error.stack || error}`);
  if (problems.length) console.error(`\nBrowser messages:\n  ${problems.join('\n  ')}`);
  if (serverLog.trim()) console.error(`\nServer output:\n${serverLog}`);
} finally {
  await browser?.close();
  server.kill();
  await fake.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
