import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('separate environments, online snapshot, safe restore and rollback', {timeout:30000}, async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'zadrooz-drill-'));
  const children = [];
  t.after(async () => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        const exit = once(child,'exit');
        child.kill();
        await exit;
      }
    }
    await rm(cwd,{recursive:true,force:true});
  });
  const options = (environment, db='') => ({cwd, env:{...process.env, HOST:'127.0.0.1', PORT:'0',
    ZADROOZ_ENV:environment, ZADROOZ_DB:db, ZADROOZ_SECURE_COOKIE:'0'}});
  const server = resolve('backend/server.mjs');
  async function start(environment, db) {
    const child = spawn(process.execPath,[server],options(environment,db));
    children.push(child);
    const [line] = await once(child.stdout,'data');
    return line.toString().trim().split(' ').at(-1);
  }
  function command(environment, script, ...args) {
    return execFileSync(process.execPath,[script,...args],{...options(environment),
      timeout:5000,encoding:'utf8',stdio:'pipe'});
  }
  const snapshot = (env,...args) => JSON.parse(command(env,resolve('backend/snapshot.mjs'),...args));
  const prod = await start('production');
  const stage = await start('staging');
  const cookie = async url => (await fetch(url+'/app/')).headers.get('set-cookie');
  const session = await cookie(prod);
  assert.match(session,/; Secure/);
  const headers = {cookie:session.split(';')[0]};
  const get = (url,h=headers) => fetch(url+'/api/v1/orders',{headers:h});
  const list = async url => (await (await get(url)).json()).orders;
  assert.equal((await get(stage)).status,401);
  assert.equal((await get(prod,{cookie:(await cookie(stage)).split(';')[0]})).status,401);
  const add = async () => {
    const response = await fetch(prod+'/api/v1/orders',{method:'POST',
      headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({
        requestId:crypto.randomUUID(),type:'تولد',city:'اصفهان',when:'این هفته',services:['طراحی دکور']})});
    assert.equal(response.status,201);
    return (await response.json()).order;
  };
  const first = await add();
  const {path} = snapshot('production','backup');
  const second = await add();
  assert.equal(snapshot('production','verify',path).orders,1);
  assert.throws(()=>snapshot('staging','restore',path,'bad.sqlite'),/environment mismatch/);
  assert.throws(()=>snapshot('production','restore',path,'data/production/zadroz.sqlite'),/sidecars|EEXIST/);
  snapshot('production','restore',path,'restored.sqlite');
  assert.throws(()=>snapshot('production','restore',path,'restored.sqlite'),/EEXIST/);
  assert.throws(()=>execFileSync(process.execPath,[server],{...options('staging','restored.sqlite'),
    stdio:'pipe',timeout:3000}),/environment mismatch/);
  const restored = await start('production','restored.sqlite');
  assert.deepEqual(await list(restored),[first]);
  assert.deepEqual(await list(prod),[second,first]);
  await appendFile(path,'corrupt');
  assert.throws(()=>snapshot('production','restore',path,'corrupt.sqlite'),/Checksum mismatch/);
});
