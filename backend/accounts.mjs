import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const tokenPattern = /^[a-f0-9]{64}$/;
const duration = 7 * 86400;
const options = { N: 2 ** 16, r: 8, p: 2, maxmem: 96 * 1024 * 1024 };

export async function makeAccounts(db, secure, RequestError) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL,
      hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('customer', 'admin'))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS auth_sessions (
      digest TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS claimed_guests (session TEXT PRIMARY KEY) STRICT;
  `);
  const getUser = db.prepare('SELECT * FROM users WHERE username = ?');
  const saveUser = db.prepare('INSERT INTO users (username,salt,hash,role) VALUES (?,?,?,?)');
  const getSession = db.prepare('SELECT users.id, username, role FROM auth_sessions JOIN users ON users.id = user_id WHERE digest = ? AND expires > ?');
  const saveSession = db.prepare('INSERT INTO auth_sessions VALUES (?,?,?)');
  const removeSession = db.prepare('DELETE FROM auth_sessions WHERE digest = ?');
  const clearExpired = db.prepare('DELETE FROM auth_sessions WHERE expires <= ?');
  const claimGuest = db.prepare('INSERT OR IGNORE INTO claimed_guests VALUES (?)');
  const isClaimed = db.prepare('SELECT 1 FROM claimed_guests WHERE session = ?');
  const moveOrders = db.prepare("UPDATE orders SET session = ?, payload = json_set(payload, '$.accountOrder', json('true')) WHERE session = ?");
  const digest = token => createHash('sha256').update(token).digest('hex');
  const attempts = new Map();
  let hashesInProgress = 0;
  let windowEnds = 0;
  let total = 0;

  function credentials(input) {
    const username = typeof input?.username === 'string' ? input.username.trim().toLowerCase() : '';
    const password = input?.password;
    if (!usernamePattern.test(username) || typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password) > 256) {
      throw new RequestError(400, 'Invalid username or password format');
    }
    return { username, password };
  }

  async function passwordHash(password, salt) {
    if (hashesInProgress >= 2) throw new RequestError(429, 'Try again shortly');
    hashesInProgress++;
    try {
      return await derive(password, salt, 64, options);
    } finally {
      hashesInProgress--;
    }
  }

  const adminUser = process.env.ZADROOZ_ADMIN_USERNAME;
  const adminPassword = process.env.ZADROOZ_ADMIN_PASSWORD;
  if (adminUser || adminPassword) {
    const login = credentials({ username: adminUser, password: adminPassword });
    const existing = getUser.get(login.username);
    if (existing && existing.role !== 'admin') throw new Error('Configured admin username already belongs to a customer');
    if (!existing) {
      const salt = randomBytes(16).toString('hex');
      saveUser.run(login.username, salt, (await passwordHash(login.password, salt)).toString('hex'), 'admin');
    }
    delete process.env.ZADROOZ_ADMIN_PASSWORD;
  }

  function identify(token) {
    return tokenPattern.test(token || '') ? getSession.get(digest(token), Date.now()) : undefined;
  }

  function setCookie(res, token, age) {
    res.setHeader('Set-Cookie', 'zadroz_auth=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + secure);
  }

  async function authenticate(input, register, guest, oldToken, res) {
    const { username, password } = credentials(input);
    if (Date.now() >= windowEnds) {
      attempts.clear();
      total = 0;
      windowEnds = Date.now() + 60_000;
    }
    const count = attempts.get(username) || 0;
    if (++total > 60 || count >= 5) throw new RequestError(429, 'Too many attempts');
    attempts.set(username, count + 1);
    let user = getUser.get(username);
    if (register && user) throw new RequestError(409, 'Username unavailable');
    const salt = user?.salt || randomBytes(16).toString('hex');
    const hash = await passwordHash(password, salt);
    if (!register && (!user || !timingSafeEqual(hash, Buffer.from(user.hash, 'hex')))) {
      throw new RequestError(401, 'Invalid username or password');
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      if (register) {
        if (getUser.get(username)) throw new RequestError(409, 'Username unavailable');
        const id = saveUser.run(username, salt, hash.toString('hex'), 'customer').lastInsertRowid;
        user = { id, username, role: 'customer' };
        if (guest && claimGuest.run(guest).changes) moveOrders.run('account:' + id, guest);
      }
      clearExpired.run(Date.now());
      if (tokenPattern.test(oldToken || '')) removeSession.run(digest(oldToken));
      const token = randomBytes(32).toString('hex');
      saveSession.run(digest(token), user.id, Date.now() + duration * 1000);
      db.exec('COMMIT');
      attempts.delete(username);
      setCookie(res, token, duration);
      return { username: user.username, role: user.role };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function logout(token, res) {
    if (tokenPattern.test(token || '')) removeSession.run(digest(token));
    setCookie(res, '', 0);
  }

  return { identify, authenticate, logout, guestAvailable: guest => guest && !isClaimed.get(guest) };
}
