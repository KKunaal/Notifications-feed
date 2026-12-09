export function getConfig() {
  const env = process.env;
  return {
    ccBaseUrl: (env.CC_BASE_URL || 'https://devapi.currencycloud.com').replace(/\/+$/, ''),
    ccTimeoutMs: Number(env.CC_TIMEOUT_MS) > 0 ? Number(env.CC_TIMEOUT_MS) : 20000,
    onVercel: Boolean(env.VERCEL),
    sessionTtlSeconds: 8 * 60 * 60,
    // Local runs keep a redacted JSONL journal like the terminal lab. Set CC_LOG_DIR= to disable.
    logDir: env.CC_LOG_DIR !== undefined ? env.CC_LOG_DIR : env.VERCEL ? '' : 'logs',
    notificationMaxBytes: 8 * 1024,
  };
}

export function environmentLabel(baseUrl) {
  const host = new URL(baseUrl).host;
  if (host === 'devapi.currencycloud.com') return { host, name: 'Demo' };
  if (host === 'api.currencycloud.com') return { host, name: 'Production' };
  return { host, name: 'Custom' };
}
