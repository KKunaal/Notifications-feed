import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export function digestOf(message) {
  return crypto.createHash('sha256').update(String(message)).digest('hex');
}

// Entries written by the original feed had only {time, message}.
export function normalize(entry) {
  const digest = entry.digest || digestOf(entry.message);
  return {
    id: entry.id || `legacy-${digestOf(`${entry.time}|${entry.message}`).slice(0, 16)}`,
    time: entry.time,
    message: String(entry.message ?? ''),
    signature: entry.signature || 'unknown',
    digest,
  };
}

function sortNewestFirst(entries) {
  return entries.sort((a, b) => b.time.localeCompare(a.time) || b.id.localeCompare(a.id));
}

function newEntry({ message, signature }) {
  return { id: crypto.randomUUID(), time: new Date().toISOString(), message, signature, digest: digestOf(message) };
}

export class MemoryStore {
  constructor(limit = 500) {
    this.limit = limit;
    this.entries = [];
  }
  async list() {
    return sortNewestFirst(this.entries.map(normalize));
  }
  async add(input) {
    const digest = digestOf(input.message);
    const existing = this.entries.find((entry) => normalize(entry).digest === digest);
    if (existing) return { entry: normalize(existing), duplicate: true };
    const entry = newEntry(input);
    this.entries = sortNewestFirst([entry, ...this.entries]).slice(0, this.limit);
    return { entry, duplicate: false };
  }
}

export class FileStore {
  constructor(file, limit = 500) {
    this.file = path.resolve(file);
    this.limit = limit;
    this.queue = Promise.resolve();
  }
  async read() {
    try {
      const entries = JSON.parse(await fs.readFile(this.file, 'utf8'));
      return Array.isArray(entries) ? entries.map(normalize) : [];
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }
  async list() {
    return sortNewestFirst(await this.read());
  }
  add(input) {
    const run = this.queue.then(async () => {
      const entries = await this.read();
      const digest = digestOf(input.message);
      const existing = entries.find((entry) => entry.digest === digest);
      if (existing) return { entry: existing, duplicate: true };
      const entry = newEntry(input);
      const next = sortNewestFirst([entry, ...entries]).slice(0, this.limit);
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      await fs.writeFile(temp, JSON.stringify(next, null, 1), { mode: 0o600 });
      await fs.rename(temp, this.file);
      return { entry, duplicate: false };
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

// Original storage: a JSON file committed to this repository through the GitHub contents API.
export class GitHubStore {
  constructor({ repo, token, filePath = 'docs/feed.json', branch, limit = 100, fetchImpl = fetch }) {
    this.url = `https://api.github.com/repos/${repo}/contents/${filePath}`;
    this.branch = branch;
    this.limit = limit;
    this.fetch = fetchImpl;
    this.headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'currencycloud-console',
    };
    this.cache = null;
  }
  async read() {
    const url = this.branch ? `${this.url}?ref=${encodeURIComponent(this.branch)}` : this.url;
    const response = await this.fetch(url, { headers: this.headers });
    if (response.status === 404) return { sha: undefined, entries: [] };
    if (!response.ok) throw new Error(`GitHub read: ${response.status}`);
    const { sha, content } = await response.json();
    const entries = JSON.parse(Buffer.from(content || 'W10=', 'base64').toString('utf8'));
    return { sha, entries: Array.isArray(entries) ? entries.map(normalize) : [] };
  }
  async list() {
    if (this.cache && Date.now() - this.cache.at < 3000) return this.cache.entries;
    const { entries } = await this.read();
    this.cache = { at: Date.now(), entries: sortNewestFirst(entries) };
    return this.cache.entries;
  }
  async add(input) {
    const digest = digestOf(input.message);
    for (let attempt = 0; attempt < 3; attempt++) {
      const { sha, entries } = await this.read();
      const existing = entries.find((entry) => entry.digest === digest);
      if (existing) return { entry: existing, duplicate: true };
      const entry = newEntry(input);
      const next = sortNewestFirst([entry, ...entries]).slice(0, this.limit);
      const body = {
        message: 'Record notification',
        content: Buffer.from(JSON.stringify(next)).toString('base64'),
        ...(sha ? { sha } : {}),
        ...(this.branch ? { branch: this.branch } : {}),
      };
      const write = await this.fetch(this.url, { method: 'PUT', headers: this.headers, body: JSON.stringify(body) });
      if (write.status === 409) continue;
      if (!write.ok) throw new Error(`GitHub write: ${write.status}`);
      this.cache = null;
      return { entry, duplicate: false };
    }
    const busy = new Error('Feed busy; retry later');
    busy.busy = true;
    throw busy;
  }
}

export class UnconfiguredStore {
  constructor(reason) {
    this.reason = reason;
  }
  async list() {
    throw Object.assign(new Error(this.reason), { unconfigured: true });
  }
  async add() {
    throw Object.assign(new Error(this.reason), { unconfigured: true });
  }
}

let store;

export function getStore() {
  if (store) return store;
  const env = process.env;
  const repo =
    env.FEED_REPO || (env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG && `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}`);
  if (env.FEED_TOKEN && repo) {
    store = new GitHubStore({
      repo,
      token: env.FEED_TOKEN,
      filePath: env.FEED_PATH || 'docs/feed.json',
      branch: env.FEED_BRANCH || undefined,
      limit: Number(env.FEED_LIMIT) > 0 ? Number(env.FEED_LIMIT) : 100,
    });
  } else if (env.VERCEL) {
    const missing = !env.FEED_TOKEN ? 'FEED_TOKEN is missing' : 'FEED_REPO is missing';
    console.error(missing);
    store = new UnconfiguredStore('Feed storage is not configured');
  } else {
    store = new FileStore(env.NOTIFICATIONS_FILE || 'data/notifications.json', Number(env.FEED_LIMIT) > 0 ? Number(env.FEED_LIMIT) : 500);
  }
  return store;
}

export function setStore(next) {
  store = next;
}
