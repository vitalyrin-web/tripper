import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStand } from './stand.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const qa = (await readdir(path.join(root, 'qa'))).filter(name => /^\d\d-.*\.mjs$/.test(name)).sort();
const scripts = new Map([
  ...['test-backend', 'test-ui', 'test-gas', 'test-iframe'].map(name => [name, name + '.mjs']),
  ...qa.map(file => [path.basename(file, '.mjs'), path.join('qa', file)]),
  ['playwright', 'node_modules/@playwright/test/cli.js']
]);
const args = process.argv.slice(2);
const selected = args[0] === '--regression' ? [...scripts.keys()].filter(name => name !== 'playwright')
  : args.length ? args : [...scripts.keys()];
for (const name of selected) {
  if (!scripts.has(name)) throw new Error('Неизвестный набор: ' + name);
}

let child;
let interrupted = false;
function interrupt() {
  interrupted = true;
  process.exitCode = 1;
  child?.kill();
}
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);

for (const name of selected) {
  if (interrupted) break;
  console.log('\n' + name);
  const iframe = name === 'test-iframe';
  const stand = ['playwright', 'test-backend'].includes(name) ? null : await startStand({ iframe });
  try {
    const env = { ...process.env };
    if (stand) env.QA_BASE = stand.url;
    if (iframe) env.QA_APP_ORIGIN = stand.appOrigin;
    const params = name === 'playwright' ? ['test'] : ['test-ui', 'test-gas', 'test-iframe'].includes(name) ? [stand.url] : [];
    child = spawn(process.execPath, [scripts.get(name), ...params], { cwd: root, env, stdio: 'inherit' });
    const [code] = await once(child, 'exit');
    if (code !== 0) process.exitCode = 1;
  } finally {
    child = null;
    await stand?.close();
  }
}
