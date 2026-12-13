import {spawnSync} from 'node:child_process';
import {readdir} from 'node:fs/promises';
import {join} from 'node:path';

for (const directory of ['desktop', 'renderer', 'scripts', 'tests']) {
  const sources = (await readdir(directory)).filter(name => /\.[cm]?js$/.test(name));
  for (const name of sources) {
    const result = spawnSync(process.execPath, ['--check', join(directory, name)], {stdio: 'inherit'});
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status || 1);
  }
}
console.log('JavaScript syntax checks passed.');
