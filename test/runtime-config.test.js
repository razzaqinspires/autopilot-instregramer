import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRuntimeConfigStore } from '../src/lib/runtime-config.js';

async function withTempStore(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'autopilot-runtime-config-'));
  const filePath = path.join(directory, 'configuration.json');
  try {
    await run(filePath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('new JSON configuration defaults self-access to enabled and persists it', async () => {
  await withTempStore(async filePath => {
    const store = createRuntimeConfigStore(filePath);
    const state = await store.initialize();
    assert.equal(state.selfAccessEnabled, true);

    const saved = JSON.parse(await readFile(filePath, 'utf8'));
    assert.equal(saved.schemaVersion, 1);
    assert.equal(saved.selfAccessEnabled, true);
    assert.equal(typeof saved.updatedAt, 'string');
  });
});

test('owner setting can disable and re-enable self-access across restarts', async () => {
  await withTempStore(async filePath => {
    const first = createRuntimeConfigStore(filePath);
    await first.initialize();
    await first.setSelfAccessEnabled(false);
    assert.equal(first.get().selfAccessEnabled, false);

    const restarted = createRuntimeConfigStore(filePath);
    assert.equal((await restarted.initialize()).selfAccessEnabled, false);
    await restarted.setSelfAccessEnabled(true);

    const afterSecondRestart = createRuntimeConfigStore(filePath);
    assert.equal((await afterSecondRestart.initialize()).selfAccessEnabled, true);
  });
});

test('invalid JSON configuration fails safely instead of resetting defaults', async () => {
  await withTempStore(async filePath => {
    await writeFile(filePath, '{broken-json', 'utf8');
    const store = createRuntimeConfigStore(filePath);
    await assert.rejects(() => store.initialize(), SyntaxError);
    assert.equal(await readFile(filePath, 'utf8'), '{broken-json');
  });
});

test('self-access setter rejects non-boolean values', async () => {
  await withTempStore(async filePath => {
    const store = createRuntimeConfigStore(filePath);
    await store.initialize();
    await assert.rejects(() => store.setSelfAccessEnabled('yes'), TypeError);
  });
});
