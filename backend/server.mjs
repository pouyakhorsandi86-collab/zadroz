import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeAccounts } from './accounts.mjs';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);
const dbPath = resolve(process.env.ZADROOZ_DB || 'data/zadroz.sqlite');
const secure = process.env.ZADROOZ_SECURE_COOKIE === '1' ? '; Secure' : '';
const html = await readFile(new URL('../index.html', import.meta.url));
const accountPage = await readFile(new URL('../account.html', import.meta.url));
const accountScript = await readFile(new URL('../account.js', import.meta.url));
await mkdir(dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
db.exec('CREATE TABLE IF NOT EXISTS orders (session TEXT NOT NULL, request_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY (session, request_id)) STRICT');
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS orders_code ON orders(json_extract(payload, '$.code'))");
const listAdmin = db.prepare("SELECT rowid, payload FROM orders WHERE rowid < ? ORDER BY rowid DESC LIMIT 50");
const updateStatus = db.prepare("UPDATE orders SET payload = json_set(payload, '$.opsStatus', ?) WHERE json_extract(payload, '$.code') = ? AND coalesce(json_extract(payload, '$.opsStatus'), 'new') = ?");
const statusLabels = { new: 'جدید', reviewing: 'در حال بررسی', confirmed: 'هماهنگ‌شده', completed: 'انجام‌شده', cancelled: 'لغوشده' };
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

const accounts = await makeAccounts(db, secure, RequestError);

async function readJson(req) {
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
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'Invalid JSON');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RequestError(400, 'Expected JSON object');
  return input;
}

async function parseOrder(req) {
  const input = await readJson(req);
  if (typeof input.requestId !== 'string' || !uuid.test(input.requestId) ||
      !Array.isArray(input.services) || !input.services.length ||
      !input.services.every(service => services.has(service))) {
    throw new RequestError(400, 'Invalid order');
  }
  const order = {};
  for (const key of ['type', 'btype', 'style', 'when', 'date', 'city', 'guestsLabel', 'budget']) {
    const value = input[key];
    if (value == null) continue;
    if (typeof value !== 'string' || value.length > 150) {
      throw new RequestError(400, 'Invalid order field: ' + key);
    }
    order[key] = value.trim();
  }
  if (!order.type || !order.when || !order.city) {
    throw new RequestError(400, 'Event type, date preference and city are required');
  }
  order.services = [...new Set(input.services)];
  order.vendorSel = {};
  for (const service of order.services) {
    const index = input.vendorSel?.[service];
    if (index == null) continue;
    if (!Number.isInteger(index) || index < 0 || index > 2) {
      throw new RequestError(400, 'Invalid vendor selection');
    }
    order.vendorSel[service] = index;
  }
  return { requestId: input.requestId.toLowerCase(), order };
}

createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const pathname = req.url.split('?')[0];
  const cookie = (req.headers.cookie || '').match(/(?:^|;\s*)zadroz_session=([^;]+)/)?.[1];
  const guest = token.test(cookie || '') ? cookie : null;
  const authToken = (req.headers.cookie || '').match(/(?:^|;\s*)zadroz_auth=([^;]+)/)?.[1];
  const query = new URLSearchParams(req.url.split('?')[1]);
  try {
    const user = accounts.identify(authToken);
    const account = user ? { username: user.username, role: user.role } : null;
    if (['POST', 'PATCH'].includes(req.method) && req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
      throw new RequestError(403, 'Use the same origin as the application');
    }
    if (req.method === 'GET' && ['/', '/index.html', '/account'].includes(pathname)) {
      if (!accounts.guestAvailable(guest) && !user) {
        res.setHeader('Set-Cookie', 'zadroz_session=' + randomBytes(32).toString('hex') +
          '; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000' + secure);
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(pathname === '/account' ? accountPage : html);
      return;
    }
    if (req.method === 'GET' && pathname === '/zadroz-config.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end('window.ZADROOZ_CONFIG = Object.freeze({ apiBase: "/api/v1" });');
      return;
    }
    if (req.method === 'GET' && pathname === '/api/v1/health') {
      db.prepare('SELECT 1').get();
      json(res, 200, { status: 'ok' });
      return;
    }
    if (req.method === 'GET' && pathname === '/account.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(accountScript);
      return;
    }
    if (req.method === 'GET' && pathname === '/api/v1/account') return json(res, 200, { account });
    if (req.method === 'POST' && ['/api/v1/login', '/api/v1/register', '/api/v1/logout'].includes(pathname)) {
      const input = await readJson(req);
      if (pathname === '/api/v1/logout') {
        accounts.logout(authToken, res);
        return json(res, 200, { account: null });
      }
      if (user) throw new RequestError(409, 'Sign out before switching accounts');
      const registered = pathname === '/api/v1/register';
      const signedIn = await accounts.authenticate(input, registered, guest, authToken, res);
      return json(res, registered ? 201 : 200, { account: signedIn });
    }
    if (pathname === '/api/v1/admin/orders') {
      if (user?.role !== 'admin') throw new RequestError(account ? 403 : 401, 'Administrator access required');
      if (req.method === 'GET') {
        const before = Number(query.get('before') ?? Number.MAX_SAFE_INTEGER);
        if (!Number.isSafeInteger(before) || before < 1) throw new RequestError(400, 'Invalid cursor');
        const rows = listAdmin.all(before);
        return json(res, 200, { orders: rows.map(row => JSON.parse(row.payload)), statuses: statusLabels,
          next: rows.length === 50 ? rows.at(-1).rowid : null });
      }
      if (req.method === 'PATCH') {
        const { code, status, previous } = await readJson(req);
        if (typeof code !== 'string' || !uuid.test(code.slice(4)) || !code.startsWith('ZDR-') ||
            typeof previous !== 'string' || !Object.hasOwn(statusLabels, previous) ||
            typeof status !== 'string' || !Object.hasOwn(statusLabels, status)) {
          throw new RequestError(400, 'Invalid order update');
        }
        if (!updateStatus.run(status, code, previous).changes) throw new RequestError(409, 'Order changed; refresh the list');
        return json(res, 200, { status });
      }
      res.setHeader('Allow', 'GET, PATCH');
      throw new RequestError(405, 'Method not allowed');
    }
    const session = user ? 'account:' + user.id : accounts.guestAvailable(guest) ? guest : null;
    if (pathname !== '/api/v1/orders') throw new RequestError(404, 'Not found');
    if (!session) throw new RequestError(401, 'Open the application to initialize a session');
    if (req.method === 'GET') {
      json(res, 200, { account, orders: list.all(session).map(row => JSON.parse(row.payload)) });
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      throw new RequestError(405, 'Method not allowed');
    }
    const { requestId, order } = await parseOrder(req);
    if (!user && !accounts.guestAvailable(guest)) throw new RequestError(409, 'Browser session changed; reload the app');
    const created = {
      ...order,
      ...(user ? { accountOrder: true } : {}),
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
    if (error instanceof RequestError) {
      json(res, error.status, { error: error.message });
      return;
    }
    console.error(error);
    json(res, 500, { error: 'Internal server error' });
  }
}).listen(port, host, function () {
  console.log('Zadroz listening on http://' + host + ':' + this.address().port);
});
