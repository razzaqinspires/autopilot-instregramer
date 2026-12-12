import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadPlugins } from '../src/lib/plugin-loader.js';

test('loads plugin commands and generates menu entries from active manifests', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'autopilot-plugins-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(path.join(directory, 'alpha.js'), `export default {
    name: 'alpha', menuSection: 'ALPHA', commands: ['alpha', 'alias'],
    commandDescriptions: { alpha: 'primary command' }, execute: async () => {}
  };`);
  const plugins = await loadPlugins(directory);
  assert.equal(plugins.get('alpha').name, 'alpha');
  assert.equal(plugins.get('alias').name, 'alpha');
  assert.deepEqual(plugins.menuEntries.map(item => item.command), ['alpha', 'alias']);
  assert.equal(plugins.menuEntries[0].description, 'primary command');
});

test('rejects a colliding plugin atomically without registering its other commands', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'autopilot-plugins-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(path.join(directory, 'a.js'), `export default {
    name: 'first', commands: ['shared'], execute: async () => {}
  };`);
  await writeFile(path.join(directory, 'b.js'), `export default {
    name: 'second', commands: ['shared', 'must-not-register'], execute: async () => {}
  };`);
  const plugins = await loadPlugins(directory);
  assert.equal(plugins.has('shared'), true);
  assert.equal(plugins.has('must-not-register'), false);
});
