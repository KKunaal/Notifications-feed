import { ccHandler, notificationsHandler, sessionHandler } from './handlers.js';
import { sendJson } from './http.js';

const ROUTES = {
  '/api/session': sessionHandler,
  '/api/cc': ccHandler,
  '/api/notifications': notificationsHandler,
};

export async function route(req, res) {
  const { pathname } = new URL(req.url, 'http://localhost');
  const handler = ROUTES[pathname.replace(/\/+$/, '')];
  if (!handler) return sendJson(res, 404, { error: 'not_found', message: 'Unknown API route.' });
  return handler(req, res);
}
