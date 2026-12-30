import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const environment = process.env.ZADROOZ_ENV ?? 'development';
const ports = { development: 3000, staging: 3100, production: 3200 };
if (!Object.hasOwn(ports, environment)) throw Error('Unknown ZADROOZ_ENV');
export const defaultPort = ports[environment];
export const dbPath = resolve(process.env.ZADROOZ_DB ||
  (environment === 'development' ? 'data/zadroz.sqlite' : 'data/' + environment + '/zadroz.sqlite'));
export const cookieName = environment === 'development' ? 'zadroz_session' : 'zadroz_' + environment + '_session';

export function checkEnvironment(db) {
  const row = db.prepare('SELECT name FROM zadrooz_environment WHERE id=1').get();
  if (row?.name !== environment) throw Error('Database environment mismatch');
}

export function openDatabase() {
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all();
    if (!tables.some(t => t.name === 'zadrooz_environment')) {
      // Only local development may adopt the original unlabelled database.
      if (tables.length && (environment !== 'development' || !tables.some(t => t.name === 'orders'))) {
        throw Error('Refusing unlabelled database');
      }
      db.exec('CREATE TABLE zadrooz_environment (id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL) STRICT');
      db.prepare('INSERT INTO zadrooz_environment VALUES(1, ?)').run(environment);
    }
    checkEnvironment(db);
    db.exec('COMMIT; PRAGMA journal_mode=WAL;');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
