import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('splash keeps the mascot and tagline without the wordmark', () => {
  const splash = html.split('id="view-splash">')[1].split('<!--')[0];
  assert.match(splash, /<img [^>]*src="data:image\/svg\+xml/);
  assert.match(splash, /پلتفرم هوشمند برگزاری تولد/);
  assert.doesNotMatch(splash, /#zd-logo/);
});

test('shared UI has no legacy order form or orphaned order actions', () => {
  assert.doesNotMatch(html, /startWizard|view-wizard|wizContinue|renderWiz|سفارش سریع ۴ قدمی/);
  assert.match(html, /class="banner"[^>]+data-action="openChat"/);
  assert.match(html, /id="view-summary"/);
  const registered = new Set([...html.matchAll(/case '([a-zA-Z0-9]+)':/g)].map(m => m[1]));
  for (const [, action] of html.matchAll(/data-action="([a-zA-Z0-9]+)"/g)) {
    assert.ok(registered.has(action), 'Missing handler for ' + action);
  }
});

test('each team has its own photo across results, cards and details', () => {
  const photos = JSON.parse(html.match(/^const TEAM_PHOTOS = (.+);$/m)[1]);
  const teams = Object.values(photos).flat();
  assert.equal(teams.length, 18);
  assert.equal(new Set(teams).size, teams.length);
  for (const uri of teams) assert.ok(/^data:image\/(jpeg|webp);base64,/.test(uri));
  for (const className of ['team-thumb', 'v-img', 'vp-hero']) {
    assert.ok(html.includes('class="' + className + '"') &&
        html.split('class="' + className + '"')[1].split('>')[0].includes('TEAM_PHOTOS[svc]'));
  }
});
