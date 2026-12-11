import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { parseCommand } from '../src/lib/message.js';
import {
  evaluateOwnerExpression,
  runOwnerCli,
  getOwnerCliHelp
} from '../src/lib/owner-console.js';

test('operator syntax is parsed before regular command prefixes', () => {
  assert.deepEqual(parseCommand('=> 1 + 2'), {
    prefix: '=>',
    command: 'owner-eval',
    args: ['1', '+', '2'],
    rawArgs: '1 + 2'
  });
  assert.deepEqual(parseCommand('$ git status'), {
    prefix: '$',
    command: 'owner-exec',
    args: ['git', 'status'],
    rawArgs: 'git status'
  });
  assert.equal(parseCommand('.ping').command, 'ping');
});

test('owner evaluator supports arithmetic, constants, and approved helpers', () => {
  assert.equal(evaluateOwnerExpression('1 + 2 * 3'), 7);
  assert.equal(evaluateOwnerExpression('sqrt(144) + pow(2, 8)'), 268);
  assert.equal(evaluateOwnerExpression('pi * 2'), Math.PI * 2);
  assert.equal(evaluateOwnerExpression('upper("autopilot")'), 'AUTOPILOT');
  assert.equal(evaluateOwnerExpression('len("hello")'), 5);
  assert.equal(evaluateOwnerExpression('"Auto" + "pilot"'), 'Autopilot');
});

test('owner evaluator rejects arbitrary JavaScript and invalid math', () => {
  assert.throws(() => evaluateOwnerExpression('process.exit()'), /tidak dikenali|tidak diizinkan|Karakter/);
  assert.throws(() => evaluateOwnerExpression('globalThis.process'), /tidak dikenali|token tambahan|Karakter/);
  assert.throws(() => evaluateOwnerExpression('1 / 0'), /nol/);
  assert.throws(() => evaluateOwnerExpression('import("node:fs")'), /Karakter|tidak dikenali|tidak diizinkan/);
  assert.throws(() => evaluateOwnerExpression('2 ** 1024'), /finite/);
});

test('owner CLI only accepts exact approved commands and does not invoke a shell', async () => {
  assert.match(getOwnerCliHelp(), /Perintah di luar daftar ditolak/);
  const output = await runOwnerCli('node --version');
  assert.match(output, /exit: 0/);
  assert.match(output, /v\d+/);
  await assert.rejects(() => runOwnerCli('git status; rm -rf /'), /allowlist/);
  await assert.rejects(() => runOwnerCli('node -e process.exit(1)'), /allowlist/);
});


test('owner CLI exposes safe maintenance commands and confines mkdir to the project', async () => {
  const help = getOwnerCliHelp();
  assert.match(help, /\$ npm install/);
  assert.match(help, /\$ pip install --upgrade instagrapi/);
  assert.match(help, /\$ mkdir -p/);
  assert.match(help, /\.venv/);
  assert.match(help, /npm install memakai --ignore-scripts/);

  const directory = '.owner-exec-test-' + process.pid;
  try {
    const output = await runOwnerCli('mkdir -p ' + directory + '/nested');
    assert.match(output, /exit: 0/);
    assert.match(output, /Directory ready:/);

    await assert.rejects(() => runOwnerCli('mkdir -p ../outside-project'), /Path mkdir tidak valid/);
    await assert.rejects(() => runOwnerCli('mkdir -p /tmp/outside-project'), /Path mkdir tidak valid|Gunakan/);
    await assert.rejects(
      () => runOwnerCli('mkdir -p ' + directory + '; touch /tmp/x'),
      /Batch ditolak|allowlist/
    );
    await assert.rejects(() => runOwnerCli('pip install random-package'), /allowlist/);
    await assert.rejects(() => runOwnerCli('npm install random-package'), /allowlist/);
  } finally {
    await rm(join(process.cwd(), directory), { recursive: true, force: true });
  }
});

test('owner CLI accepts sequential newline-separated commands with optional dollar prefixes', async () => {
  const output = await runOwnerCli('node --version\n$ npm --version\n$ help');
  assert.match(output, /\$ node --version\nexit: 0/);
  assert.match(output, /\$ npm --version\nexit: 0/);
  assert.match(output, /OWNER EXEC/);

  await assert.rejects(
    () => runOwnerCli('node --version\n$ npm install random-package\n$ npm --version'),
    /Batch ditolak: baris 2/
  );
  await assert.rejects(
    () => runOwnerCli('git pull\nexit: 0\nAlready up to date.\nFrom https://github.com/example/repo'),
    /Batch ditolak/
  );

  await assert.rejects(
    () => runOwnerCli(Array(9).fill('node --version').join('\n')),
    /Maksimal 8 perintah/
  );
});
