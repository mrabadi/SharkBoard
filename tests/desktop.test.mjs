import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import desktop from '../desktop/asset-route.cjs';

test('desktop protocol serves the editor and static assets through the SharkBoard origin', () => {
  assert.deepEqual(desktop.assetRoute('sharkboard://app/renderer/app.mjs'), {
    file: 'renderer/app.mjs', type: 'text/javascript; charset=utf-8',
  });
  assert.equal(desktop.assetRoute('sharkboard://app/').file, 'index.html');
  assert.equal(desktop.assetRoute('sharkboard://app/assets/sharkboard.png').type, 'image/png');
  for (const url of [
    'sharkboard://elsewhere/index.html', 'https://app/index.html', 'sharkboard://app/desktop/main.cjs',
    'sharkboard://app/renderer/%2e%2e%2fpackage.json', 'sharkboard://app/package.json',
  ]) assert.equal(desktop.assetRoute(url), null, url);
  assert.equal(desktop.isEditor('sharkboard://app/index.html'), true);
  assert.equal(desktop.isEditor('sharkboard://app/renderer/app.mjs'), false);
});

test('the editor header and favicon use the desktop shark PNG', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const favicon = html.match(/<link\b[^>]*\brel="icon"[^>]*>/)?.[0];
  const header = html.match(/<header\b[^>]*>[\s\S]*?<\/header>/)?.[0];
  assert.match(favicon, /\btype="image\/png"[^>]*\bhref="assets\/sharkboard\.png"/);
  assert.match(header, /<img\b[^>]*\bsrc="assets\/sharkboard\.png"/);
});
