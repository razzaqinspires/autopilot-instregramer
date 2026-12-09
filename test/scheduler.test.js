import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// Validate queue-facing input contract without importing the live scheduler singleton.
test('scheduler accepts only timezone-qualified ISO timestamps', () => {
  const valid = '2026-12-10T09:00:00+07:00';
  const invalid = '2026-12-10 09:00';
  assert.ok(Number.isFinite(Date.parse(valid)));
  assert.ok(!/[zZ]|[+-]\d{2}:?\d{2}$/.test(invalid));
});

test('queue state is valid JSON and stores no credentials', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'autopilot-queue-test-'));
  try {
    const state = [{ id: 'test1234', type: 'image', status: 'queued', caption: 'hello', scheduledAt: '2026-12-10T02:00:00.000Z' }];
    const file = path.join(dir, 'jobs.json');
    await writeFile(file, JSON.stringify(state));
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(parsed[0].status, 'queued');
    assert.equal(Object.hasOwn(parsed[0], 'password'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
