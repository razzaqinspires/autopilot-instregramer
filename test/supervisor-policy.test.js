import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isWatchableSourcePath,
  normalizeWatchPath,
  requiresDependencyRefresh
} from '../src/lib/supervisor-policy.js';

test('watch policy includes runtime source files and package manifests', () => {
  for (const file of [
    'src/index.js',
    'src/lib/scheduler.js',
    'plugins/instagram.js',
    'python/instagram_bridge.py',
    'scripts/setup-python.sh',
    'package.json',
    'package-lock.json',
    'npm-shrinkwrap.json',
    'requirements.txt'
  ]) assert.equal(isWatchableSourcePath(file), true, file);
});

test('watch policy ignores secrets, runtime state, dependencies, and documentation', () => {
  for (const file of [
    '.env',
    '.env.production',
    'README.md',
    'LICENSE',
    '.git/config',
    'node_modules/chokidar/index.js',
    '.venv/lib/python/site.py',
    'session/creds.json',
    'data/private/instagram-session.json',
    '../outside.js',
    '/tmp/outside.js'
  ]) assert.equal(isWatchableSourcePath(file), false, file);
});

test('watch paths normalize Windows separators', () => {
  assert.equal(normalizeWatchPath('src\\lib\\worker.js'), 'src/lib/worker.js');
  assert.equal(isWatchableSourcePath('plugins\\owner-console.js'), true);
});

test('dependency refresh is only requested for npm manifests', () => {
  assert.equal(requiresDependencyRefresh(['src/index.js', 'plugins/help.js']), false);
  assert.equal(requiresDependencyRefresh(['package.json']), true);
  assert.equal(requiresDependencyRefresh(['package-lock.json']), true);
});
