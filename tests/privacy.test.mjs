import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

test('invalid input and internal failures log only safe metadata', {timeout:20000}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zadrooz-log-'));
  const path = join(dir, 'test.sqlite');
  const child = spawn(process.execPath, ['backend/server.mjs'], {
    env: {...process.env, ZADROOZ_DB:path, ZADROOZ_ENV:'development', PORT:'0', HOST:'127.0.0.1'},
    stdio:['ignore','pipe','pipe'],
  });
  let logs = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { logs += chunk; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child,'close');
      child.kill();
      await exit;
    }
    await rm(dir,{recursive:true,force:true});
  });
  const [line] = await once(child.stdout,'data');
  const origin = line.toString().trim().split(' ').at(-1);
  child.stdout.on('data', chunk => { logs += chunk; });
  const cookie = (await fetch(origin)).headers.get('set-cookie').split(';')[0];
  const marker = 'private-test-' + crypto.randomUUID();
  const order = {requestId:crypto.randomUUID(),type:'تولد',city:marker,when:'این هفته',services:['گل‌آرایی']};
  const api = origin + '/api/v1/orders?note=' + marker;
  const headers = {cookie, 'Content-Type':'application/json', 'X-Request-Id':marker};
  const post = body => fetch(api,{method:'POST',headers,body});
  const ids = [];
  async function denied(response,status) {
    assert.equal(response.status,status);
    const data = await response.json();
    assert.equal(data.requestId,response.headers.get('X-Request-Id'));
    assert.match(data.requestId,/^[a-f0-9-]{36}$/);
    assert.ok(!JSON.stringify(data).includes(marker));
    if (status === 500) assert.equal(data.error,'Internal server error');
    ids.push(data.requestId);
  }
  for (const patch of [
    {type:'   '},{type:'<sample>'},{type:'first\nsecond'},{type:'a\u202eb'},
    {type:'a'.repeat(151)},{type:'\ud800'},{city:{}},{services:['unknown']},
    {services:[...order.services,...order.services]}, {vendorSel:[]},
    {vendorSel:{'گل‌آرایی':3}},{vendorSel:{'طراحی دکور':1}},
  ]) await denied(await post(JSON.stringify({...order,...patch})),400);
  await denied(await post(marker),400);
  await denied(await post(Buffer.from([255])),400);
  await denied(await post('x'.repeat(8193)),413);
  const valid = await post(JSON.stringify({...order,paid:true,manager:marker,vendorSel:{'گل‌آرایی':0}}));
  assert.equal(valid.status,201);
  const saved = (await valid.json()).order;
  assert.equal(saved.paid,false);
  assert.notEqual(saved.manager,marker);
  // Simulate an unreadable record in the isolated test database.
  const db = new DatabaseSync(path);
  try { db.prepare('UPDATE orders SET payload=?').run(marker); } finally { db.close(); }
  await denied(await fetch(api,{headers}),500);
  const closed = once(child,'close');
  child.kill();
  await closed;
  for (const secret of [marker, cookie.split('=')[1],order.requestId,saved.code,'SyntaxError']) {
    assert.ok(!logs.includes(secret));
  }
  const records = logs.trim().split('\n').map(row=>JSON.parse(row));
  assert.equal(new Set(ids).size,ids.length);
  assert.deepEqual(records.map(row=>row.requestId),ids);
  for (const row of records) {
    assert.deepEqual(Object.keys(row).sort(),['event','requestId','route','status','time']);
    assert.equal(row.route,'orders');
    assert.equal(row.event,row.status === 500 ? 'server_failure' : 'request_rejected');
  }
});
