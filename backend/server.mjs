import { policyPages } from './policies.mjs';
import { recordFailure } from './diagnostics.mjs';
import { contentPolicy, setSecurityHeaders } from './security.mjs';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { environment, defaultPort, cookieName, openDatabase } from './storage.mjs';

process.umask(0o077);
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT ?? defaultPort);
const secure = environment === 'production' || process.env.ZADROOZ_SECURE_COOKIE === '1' ? '; Secure' : '';
const html = await readFile(new URL('../index.html', import.meta.url));
const policy = contentPolicy(html);
const publicPolicies = policyPages(html);
const db = openDatabase();
const sessionPattern = new RegExp('(?:^|;\\s*)' + cookieName + '=([^;]+)');
db.exec('CREATE TABLE IF NOT EXISTS orders (session TEXT NOT NULL, request_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (session, request_id)) STRICT');
const list = db.prepare('SELECT payload FROM orders WHERE session = ? ORDER BY rowid DESC');
const find = db.prepare('SELECT payload FROM orders WHERE session = ? AND request_id = ?');
const insert = db.prepare('INSERT INTO orders VALUES (?, ?, ?) ON CONFLICT DO NOTHING');
const services = new Set(['طراحی دکور', 'غذا و فینگرفود', 'گل‌آرایی', 'کیک و شیرینی', 'عکاسی و فیلم‌برداری', 'موسیقی و صدا']);
const token = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function parseOrder(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'Expected application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 8192) {
      req.resume();
      throw new RequestError(413, 'Request exceeds 8 KiB');
    }
    chunks.push(chunk);
  }
  let input;
  try {
    input = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks)));
  } catch {
    throw new RequestError(400, 'Invalid JSON');
  }
  if (!input || typeof input.requestId !== 'string' || !uuid.test(input.requestId) ||
      !Array.isArray(input.services) || !input.services.length || input.services.length > services.size ||
      new Set(input.services).size !== input.services.length ||
      !input.services.every(service => services.has(service))) {
    throw new RequestError(400, 'Invalid order');
  }
  const order = {};
  for (const key of ['type', 'btype', 'style', 'when', 'date', 'city', 'guestsLabel', 'budget']) {
    const value = input[key];
    if (value == null) continue;
    if (typeof value !== 'string' || value.length > 150 || !value.isWellFormed() ||
        /[<>\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(value)) {
      throw new RequestError(400, 'Invalid order field: ' + key);
    }
    order[key] = value.normalize('NFC').trim();
  }
  if (!order.type || !order.when || !order.city) {
    throw new RequestError(400, 'Event type, date preference and city are required');
  }
  order.services = input.services;
  if (input.vendorSel !== undefined &&
      (!input.vendorSel || typeof input.vendorSel !== 'object' || Array.isArray(input.vendorSel) ||
       Object.keys(input.vendorSel).some(name => !order.services.includes(name)))) {
    throw new RequestError(400, 'Invalid vendor selection');
  }
  order.vendorSel = {};
  for (const service of order.services) {
    if (!Object.hasOwn(input.vendorSel ?? {}, service)) continue;
    const index = input.vendorSel[service];
    if (!Number.isInteger(index) || index < 0 || index > 2) {
      throw new RequestError(400, 'Invalid vendor selection');
    }
    order.vendorSel[service] = index;
  }
  return { requestId: input.requestId.toLowerCase(), order };
}

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  setSecurityHeaders(res, policy);
  const pathname = req.url.split('?')[0];
  const cookie = (req.headers.cookie || '').match(sessionPattern)?.[1];
  const session = token.test(cookie || '') ? cookie : null;
  try {
    if ((req.method === 'GET' || req.method === 'HEAD') && publicPolicies.has(pathname)) {
      const page = publicPolicies.get(pathname);
      res.writeHead(200, { 'Content-Type':'text/html; charset=utf-8', 'Content-Length':page.length });
      res.end(req.method === 'HEAD' ? undefined : page);
      return;
    }
    if (req.method === 'GET' && ['/', '/index.html', '/app', '/app/'].includes(pathname)) {
      if (!session) {
        res.setHeader('Set-Cookie', cookieName + '=' + randomBytes(32).toString('hex') +
          '; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000' + secure);
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (req.method === 'GET' && ['/zadroz-config.js', '/app/zadroz-config.js'].includes(pathname)) {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end('window.ZADROOZ_CONFIG = Object.freeze({ apiBase: "/api/v1", environment: ' + JSON.stringify(environment) + ' });');
      return;
    }
    if (req.method === 'GET' && pathname === '/api/v1/health') {
      db.prepare('SELECT 1').get();
      json(res, 200, { status: 'ok' });
      return;
    }
    if (pathname !== '/api/v1/orders') throw new RequestError(404, 'Not found');
    if (!session) throw new RequestError(401, 'Open the application to initialize a session');
    if (req.method === 'GET') {
      json(res, 200, { orders: list.all(session).map(row => JSON.parse(row.payload)) });
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      throw new RequestError(405, 'Method not allowed');
    }
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
      throw new RequestError(403, 'Use the same origin as the application');
    }
    const { requestId, order } = await parseOrder(req);
    const created = {
      ...order,
      code: 'ZDR-' + randomUUID(),
      guestsLabel: order.guestsLabel || 'تکمیل توسط مدیر جشن',
      dateLabel: order.when === 'هنوز مطمئن نیستم' ? order.date || 'هماهنگی بعدی' : order.when,
      venue: 'پیشنهاد مدیر جشن',
      manager: 'تعیین نشده',
      status: 'در انتظار پرداخت',
      paid: false,
      holdUntil: Date.now() + 48 * 60 * 60 * 1000,
    };
    const result = insert.run(session, requestId, JSON.stringify(created));
    json(res, result.changes ? 201 : 200, { order: JSON.parse(find.get(session, requestId).payload) });
  } catch (error) {
    const expected = error instanceof RequestError;
    const status = expected ? error.status : 500;
    const requestId = recordFailure(pathname, status);
    if (!res.headersSent && !res.destroyed) {
      res.setHeader('X-Request-Id', requestId);
      json(res, status, { error: expected ? error.message : 'Internal server error', requestId });
    }
  }
}).listen(port, host, function () {
  console.log('Zadroz listening on http://' + host + ':' + this.address().port);
});
