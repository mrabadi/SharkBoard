import {execFile} from 'node:child_process';
import {chmod, cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {promisify} from 'node:util';

const run = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));
const dependencies = [
  'libasound2t64 | libasound2', 'libatk-bridge2.0-0t64 | libatk-bridge2.0-0', 'libatk1.0-0t64 | libatk1.0-0',
  'libatspi2.0-0t64 | libatspi2.0-0', 'libc6', 'libcairo2', 'libcups2t64 | libcups2', 'libdbus-1-3',
  'libexpat1', 'libgbm1', 'libgcc-s1', 'libglib2.0-0t64 | libglib2.0-0', 'libgtk-3-0t64 | libgtk-3-0',
  'libnspr4', 'libnss3', 'libpango-1.0-0', 'libudev1', 'libx11-6', 'libxcb1', 'libxcomposite1',
  'libxdamage1', 'libxext6', 'libxfixes3', 'libxkbcommon0', 'libxrandr2',
];

async function stagePortable(root, runtime, portable, manifest) {
  await cp(runtime, portable, {recursive: true, preserveTimestamps: true, verbatimSymlinks: true});
  await rename(join(portable, 'electron'), join(portable, 'sharkboard-bin'));
  await rm(join(portable, 'resources', 'default_app.asar'), {force: true});

  const app = join(portable, 'resources', 'app');
  await mkdir(app, {recursive: true});
  for (const entry of ['index.html', 'desktop', 'renderer', 'assets']) {
    await cp(join(root, entry), join(app, entry), {recursive: true});
  }
  await writeFile(join(app, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');

  for (const entry of ['sharkboard', 'install-user.sh', 'sharkboard.desktop', 'sharkboard.xml']) {
    await cp(join(root, 'packaging', entry), join(portable, entry));
  }
  await chmod(join(portable, 'sharkboard'), 0o755);
  await chmod(join(portable, 'install-user.sh'), 0o755);
  await cp(join(root, 'README.md'), join(portable, 'README.md'));
}

async function stageDeb(root, staging, portable, {version}) {
  for (const entry of ['DEBIAN', 'opt', 'usr/bin', 'usr/share/applications', 'usr/share/mime/packages', 'usr/share/icons/hicolor/512x512/apps']) {
    await mkdir(join(staging, entry), {recursive: true});
  }

  const app = join(staging, 'opt/sharkboard');
  await cp(portable, app, {recursive: true, verbatimSymlinks: true});
  await chmod(join(app, 'chrome-sandbox'), 0o4755);
  await symlink('/opt/sharkboard/sharkboard', join(staging, 'usr/bin/sharkboard'));
  await cp(join(root, 'packaging/sharkboard.desktop'), join(staging, 'usr/share/applications/sharkboard.desktop'));
  await cp(join(root, 'packaging/sharkboard.xml'), join(staging, 'usr/share/mime/packages/sharkboard.xml'));
  await cp(join(root, 'assets/sharkboard.png'), join(staging, 'usr/share/icons/hicolor/512x512/apps/sharkboard.png'));

  const control = [
    'Package: sharkboard',
    `Version: ${version.replace('-', '~')}`,
    'Section: graphics',
    'Priority: optional',
    'Architecture: amd64',
    'Maintainer: SharkBoard contributors',
    `Depends: ${dependencies.join(', ')}`,
    'Recommends: shared-mime-info, desktop-file-utils',
    'Description: Pen-first desktop whiteboard',
    ' Sketch ideas, take handwritten notes, and share a canvas in meetings.',
    '',
  ];
  await writeFile(join(staging, 'DEBIAN/control'), control.join('\n'));
}

export async function packageLinux({
  root = project, runtime = join(root, 'node_modules', 'electron', 'dist'), release = join(root, 'release'),
} = {}) {
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('SharkBoard Linux packaging requires an x86-64 Linux build machine.');
  }
  const {name, productName, version, main} = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw new Error('Invalid SharkBoard package version.');
  const manifest = {name, productName, version, main};
  const basename = `sharkboard-${version}-linux-x64`;
  const archiveName = `${basename}.tar.gz`;
  const debName = `sharkboard_${version}_amd64.deb`;
  await mkdir(release, {recursive: true});
  const staging = await mkdtemp(join(release, '.build-'));
  try {
    const portable = join(staging, basename);
    const debTree = join(staging, 'deb');
    const stagedArchive = join(staging, archiveName);
    const stagedDeb = join(staging, debName);
    await stagePortable(root, runtime, portable, manifest);
    await stageDeb(root, debTree, portable, manifest);
    await run('chmod', ['-R', 'go-w', debTree]);

    const built = await Promise.allSettled([
      run('tar', ['--sort=name', '--owner=0', '--group=0', '--mode=go-w', '-czf', stagedArchive, '-C', staging, basename]),
      run('dpkg-deb', ['--root-owner-group', '-Zgzip', '-z6', '--build', debTree, stagedDeb]),
    ]);
    for (const result of built) {
      if (result.status === 'rejected') throw result.reason;
    }

    const archive = resolve(release, archiveName);
    const deb = resolve(release, debName);
    await rename(stagedArchive, archive);
    await rename(stagedDeb, deb);
    return {archive, deb};
  } finally {
    await rm(staging, {recursive: true, force: true});
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const {archive, deb} = await packageLinux();
  console.log(archive);
  console.log(deb);
}
