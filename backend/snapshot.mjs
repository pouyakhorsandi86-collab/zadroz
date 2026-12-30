import { DatabaseSync, backup } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, link, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { checkEnvironment, dbPath, environment } from './storage.mjs';

process.umask(0o077);
const [action, input, output] = process.argv.slice(2);
if (!['backup', 'verify', 'restore'].includes(action) ||
    (action !== 'backup' && !input) || (action === 'restore' && !output)) {
  throw Error('Use backup [directory] | verify <snapshot> | restore <snapshot> <new-db>');
}

async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function inspect(path) {
  const db = new DatabaseSync(path, {readOnly: true});
  try {
    checkEnvironment(db);
    const checks = db.prepare('PRAGMA integrity_check').all();
    if (checks.length !== 1 || checks[0].integrity_check !== 'ok') throw Error('Integrity check failed');
    return db.prepare('SELECT count(*) AS orders FROM orders').get().orders;
  } finally {
    db.close();
  }
}

const directory = action === 'backup' ? resolve(input || 'data/backups', environment)
  : action === 'restore' ? dirname(resolve(output)) : dirname(resolve(input));
await mkdir(directory, {recursive:true, mode:0o700});
const temp = await mkdtemp(join(directory, '.snapshot-'));
try {
  const file = join(temp, 'copy.sqlite');
  let destination;
  if (action === 'backup') {
    const source = new DatabaseSync(dbPath, {readOnly:true});
    try {
      checkEnvironment(source);
      await backup(source, file);
    } finally {
      source.close();
    }
    const copy = new DatabaseSync(file);
    try {
      copy.exec('PRAGMA journal_mode=DELETE');
    } finally {
      copy.close();
    }
    const stamp = new Date().toISOString().replaceAll(':','-');
    destination = join(directory, environment + '-' + stamp + '-' + await digest(file) + '.sqlite');
  } else {
    await copyFile(input, file);
    if (!basename(input).endsWith('-' + await digest(file) + '.sqlite')) throw Error('Checksum mismatch');
    if (action === 'restore') destination = resolve(output);
  }
  const orders = inspect(file);
  if (destination) {
    if (['-wal','-shm','-journal'].some(ext => existsSync(destination + ext))) {
      throw Error('Existing database sidecars');
    }
    // Atomic publication on the same filesystem. Never overwrite an existing file.
    await link(file, destination);
  }
  console.log(JSON.stringify({environment, action, orders, path:destination || resolve(input)}));
} finally {
  await rm(temp, {recursive:true, force:true});
}
