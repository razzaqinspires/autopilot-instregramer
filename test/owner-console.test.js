import test from 'node:test';
import assert from 'node:assert/strict';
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
