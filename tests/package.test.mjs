import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {access, chmod, mkdtemp, mkdir, readFile, readlink, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename, join} from 'node:path';
import test from 'node:test';
import {promisify} from 'node:util';

const run = promisify(execFile);

async function packagedFixture(t) {
  const {packageLinux} = await import('../scripts/package-linux.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'sharkboard-package-'));
  t.after(() => rm(directory, {recursive: true, force: true}));

  const runtime = join(directory, 'electron-runtime');
  const resources = join(runtime, 'resources');
  const release = join(directory, 'artifacts');
  await mkdir(resources, {recursive: true});
  await writeFile(join(runtime, 'electron'), "#!/bin/sh\nprintf '%s\\n' \"$@\"\n", {mode: 0o755});
  await chmod(join(runtime, 'electron'), 0o777);
  await writeFile(join(runtime, 'chrome-sandbox'), '');
  await writeFile(join(resources, 'default_app.asar'), 'stock Electron welcome app');
  await writeFile(join(runtime, 'LICENSE'), 'Electron notice');
  return {directory, ...await packageLinux({runtime, release})};
}

const linuxX64 = process.platform === 'linux' && process.arch === 'x64';

test('Linux packaging ships a portable launcher and an Ubuntu file association', {skip: !linuxX64}, async t => {
  const {directory, archive, deb} = await packagedFixture(t);
  const extracted = join(directory, 'portable bundle with spaces');
  await mkdir(extracted);
  await run('tar', ['-xzf', archive, '-C', extracted]);
  const bundle = join(extracted, basename(archive, '.tar.gz'));
  const sample = join(directory, 'A board.sharkboard');
  assert.equal((await run(join(bundle, 'sharkboard'), ['--ozone-platform=wayland', sample])).stdout, `--ozone-platform=wayland\n${sample}\n`);
  assert.equal((await stat(join(bundle, 'sharkboard-bin'))).mode & 0o022, 0);
  const app = join(bundle, 'resources', 'app');
  const manifest = JSON.parse(await readFile(join(app, 'package.json'), 'utf8'));
  assert.equal(manifest.productName, 'SharkBoard');
  await access(join(app, manifest.main));
  await access(join(app, 'renderer', 'board.mjs'));
  await access(join(app, 'assets', 'sharkboard.png'));
  assert.equal(await readFile(join(bundle, 'LICENSE'), 'utf8'), 'Electron notice');
  await assert.rejects(access(join(bundle, 'resources', 'default_app.asar')), {code: 'ENOENT'});

  const installed = join(directory, 'installed-deb');
  await run('dpkg-deb', ['-x', deb, installed]);
  assert.equal((await run('dpkg-deb', ['-f', deb, 'Architecture'])).stdout.trim(), 'amd64');
  assert.equal(await readlink(join(installed, 'usr', 'bin', 'sharkboard')), '/opt/sharkboard/sharkboard');
  const desktop = await readFile(join(installed, 'usr', 'share', 'applications', 'sharkboard.desktop'), 'utf8');
  const mime = await readFile(join(installed, 'usr', 'share', 'mime', 'packages', 'sharkboard.xml'), 'utf8');
  assert.match(desktop, /^Exec=sharkboard %f$/m);
  assert.match(desktop, /^Icon=sharkboard$/m);
  assert.match(desktop, /^MimeType=application\/vnd\.sharkboard\+json;$/m);
  assert.match(mime, /<glob pattern="\*\.sharkboard"\/>/);
  await access(join(installed, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps', 'sharkboard.png'));
  assert.equal((await stat(join(installed, 'opt', 'sharkboard', 'sharkboard-bin'))).mode & 0o022, 0);
  await access(join(installed, 'opt', 'sharkboard', 'resources', 'app', manifest.main));
  assert.equal((await stat(join(installed, 'opt', 'sharkboard', 'chrome-sandbox'))).mode & 0o7777, 0o4755);
});

test('portable registration installs a per-user launcher for a bundle path containing spaces and percent', {skip: !linuxX64}, async t => {
  const {directory, archive} = await packagedFixture(t);
  await run('tar', ['-xzf', archive, '-C', directory]);
  const bundle = join(directory, basename(archive, '.tar.gz'));
  const renamedBundle = join(directory, 'Notes 100% Portable');
  const {rename} = await import('node:fs/promises');
  await rename(bundle, renamedBundle);
  const data = join(directory, 'user data');
  await run(join(renamedBundle, 'install-user.sh'), [], {env: {...process.env, XDG_DATA_HOME: data}});
  const entry = await readFile(join(data, 'applications', 'sharkboard.desktop'), 'utf8');
  assert.match(entry, /^Exec=env -- ".*\/Notes 100%% Portable\/sharkboard" %f$/m);
  await access(join(data, 'mime', 'packages', 'sharkboard.xml'));
  await access(join(data, 'icons', 'hicolor', '512x512', 'apps', 'sharkboard.png'));
});
