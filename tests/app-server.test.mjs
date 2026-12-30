import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Android and web share the UI and order API, with isolated guest sessions', {timeout:15000}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'zadroz-'));
  const child = spawn(process.execPath, ['backend/server.mjs'], {
    env: { ...process.env, ZADROOZ_ENV:'development', HOST:'127.0.0.1', PORT:'0', ZADROOZ_DB:join(dir,'test.sqlite'), ZADROOZ_SECURE_COOKIE:'0' },
    stdio:['ignore','pipe','inherit'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'exit');
      child.kill();
      await done;
    }
    await rm(dir, {recursive:true,force:true});
  });
  const [line] = await once(child.stdout, 'data');
  const origin = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const html = await readFile('index.html', 'utf8');
  for (const topic of ['terms','cancellation','refund','privacy']) {
    const response = await fetch(origin + '/' + topic);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('set-cookie'), null);
    const text = await response.text();
    const article = text.match(/<article[\s\S]*?<\/article>/)[0];
    assert.ok(article.startsWith('<article id="' + topic + '">'));
    assert.ok(html.includes(article));
    assert.doesNotMatch(text, /<script/i);
    const head = await fetch(origin + '/' + topic, {method:'HEAD'});
    assert.equal(Number(head.headers.get('content-length')),Buffer.byteLength(text));
  }
  const session = async path => {
    const page = await fetch(origin + path);
    assert.equal(page.status, 200);
    assert.equal(await page.text(), html);
    const policy = page.headers.get('content-security-policy');
    const scripts = policy.split('; ').find(rule => rule.startsWith('script-src '));
    assert.doesNotMatch(scripts, /unsafe-inline|unsafe-eval/);
    for (const rule of ["default-src 'none'", "script-src-attr 'none'", "connect-src 'self'",
                        "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'"]) {
      assert.ok(policy.split('; ').includes(rule));
    }
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
    for (const [, body] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const digest = createHash('sha256').update(body.replace(/\r\n?/g, '\n')).digest('base64');
      assert.ok(scripts.includes("'sha256-" + digest + "'"));
    }
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    const config = new URL(html.match(/<script src="([^"]*zadroz-config.js)"/)[1], page.url);
    assert.match(await (await fetch(config)).text(), /apiBase: "\/api\/v1"/);
    return page.headers.get('set-cookie').split(';')[0];
  };
  const cookie = await session('/app/?android=1');
  const other = await session('/');
  assert.notEqual(cookie, other);
  const api = origin + '/api/v1/orders';
  const post = () => fetch(api, {
    method:'POST', headers:{cookie,'Content-Type':'application/json'},
    body:JSON.stringify(order),
  });
  const order = {requestId:crypto.randomUUID(),type:'تولد کودک',when:'این هفته',city:'اصفهان',services:['طراحی دکور']};
  const created = await post();
  assert.equal(created.status,201);
  const saved = (await created.json()).order;
  assert.equal((await post()).status,200);
  const list = async cookie => (await (await fetch(api,{headers:{cookie}})).json()).orders;
  assert.deepEqual(await list(cookie),[saved]);
  assert.deepEqual(await list(other),[]);
});
