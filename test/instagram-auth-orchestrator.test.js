import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createInstagramAuthOrchestrator,
  isSecurityStop
} from '../src/lib/instagram-auth-orchestrator.js';
import { EncryptedSessionStore } from '../src/lib/instagram-provider-igflare.js';

async function fixture(t, overrides = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'autopilot-auth-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const igflare = {
    available: async () => true,
    status: async () => { calls.push('igflare.status'); return { username: 'owner', user_id: '1' }; },
    login: async () => { calls.push('igflare.login'); return { username: 'owner', user_id: '1' }; },
    publishImage: async () => { calls.push('igflare.publishImage'); return { media_id: 'm1' }; },
    publishReel: async () => { calls.push('igflare.publishReel'); return { media_id: 'm2' }; },
    ...overrides.igflare
  };
  const instagrapi = {
    status: async () => { calls.push('instagrapi.status'); return { username: 'owner', user_id: '1' }; },
    login: async () => { calls.push('instagrapi.login'); return { username: 'owner', user_id: '1' }; },
    publishImage: async () => { calls.push('instagrapi.publishImage'); return { media_id: 'p1' }; },
    publishReel: async () => { calls.push('instagrapi.publishReel'); return { media_id: 'p2' }; },
    ...overrides.instagrapi
  };
  const orchestrator = createInstagramAuthOrchestrator({
    igflare, instagrapi, stateFile: path.join(dir, 'state.json'),
    now: () => 1_800_000_000_000, random: () => 0.5
  });
  return { orchestrator, calls, dir };
}

test('session validation prefers an existing IgFlare session', async t => {
  const { orchestrator, calls } = await fixture(t);
  const result = await orchestrator.getStatus();
  assert.equal(result.provider, 'igflare');
  assert.deepEqual(calls, ['igflare.status']);
});

test('session validation falls back to Instagrapi when IgFlare has no session', async t => {
  const { orchestrator, calls } = await fixture(t, {
    igflare: { status: async () => { calls.push('igflare.status'); const e = new Error('missing'); e.code = 'SESSION_MISSING'; throw e; } }
  });
  const result = await orchestrator.getStatus();
  assert.equal(result.provider, 'instagrapi');
  assert.deepEqual(calls, ['igflare.status', 'instagrapi.status']);
});

test('login falls back only when IgFlare is unavailable before authentication', async t => {
  const { orchestrator, calls } = await fixture(t, {
    igflare: { available: async () => false }
  });
  const result = await orchestrator.login();
  assert.equal(result.provider, 'instagrapi');
  assert.deepEqual(calls, ['instagrapi.login']);
});

test('challenge failure stops fallback and persists a manual-review block', async t => {
  const { orchestrator, calls } = await fixture(t, {
    igflare: { login: async () => { calls.push('igflare.login'); const e = new Error('challenge'); e.code = 'AUTH_STOP'; throw e; } }
  });
  await assert.rejects(orchestrator.login(), /challenge/i);
  assert.deepEqual(calls, ['igflare.login']);
  await assert.rejects(orchestrator.login(), /dikunci/i);
  assert.deepEqual(calls, ['igflare.login']);
});

test('unknown IgFlare login errors do not trigger a second provider login', async t => {
  const { orchestrator, calls } = await fixture(t, {
    igflare: { login: async () => { calls.push('igflare.login'); throw new Error('unknown failure'); } }
  });
  await assert.rejects(orchestrator.login(), /unknown failure/i);
  assert.deepEqual(calls, ['igflare.login']);
});

test('provider cooldown allows a later run to use the next provider', async t => {
  let now = 1_800_000_000_000;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'autopilot-cooldown-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const orchestrator = createInstagramAuthOrchestrator({
    stateFile: path.join(dir, 'state.json'),
    now: () => now,
    random: () => 0.5,
    igflare: {
      available: async () => true,
      login: async () => { calls.push('igflare.login'); throw new Error('transport unavailable'); }
    },
    instagrapi: {
      login: async () => { calls.push('instagrapi.login'); return { username: 'owner' }; }
    }
  });
  await assert.rejects(orchestrator.login(), /transport unavailable/i);
  const status = await orchestrator.getStatusSnapshot();
  assert.ok(status.providers.igflare.cooldownSeconds > 0);
  // Retry while IgFlare is still cooling down; the orchestrator should use Instagrapi.
  now += 30_000;
  const result = await orchestrator.login();
  assert.equal(result.provider, 'instagrapi');
  assert.deepEqual(calls, ['igflare.login', 'instagrapi.login']);
});

test('publishing uses the validated session provider and never cross-falls back', async t => {
  const { orchestrator, calls } = await fixture(t);
  const result = await orchestrator.publish('reel', { filePath: '/tmp/video.mp4', caption: 'test' });
  assert.equal(result.provider, 'igflare');
  assert.deepEqual(calls, ['igflare.status', 'igflare.publishReel']);
});

test('security classifications are fail-closed', () => {
  assert.equal(isSecurityStop(Object.assign(new Error('challenge'), { code: 'AUTH_STOP' })), true);
  assert.equal(isSecurityStop(new Error('ordinary programming error')), false);
});

test('IgFlare session store encrypts data and rejects the wrong key', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'autopilot-session-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'session.enc');
  const store = new EncryptedSessionStore(file, Buffer.alloc(32, 7));
  const session = { auth: { userId: '123', authorization: 'sensitive-token' }, profile: { appVersion: 'test' } };
  await store.save(session);
  const raw = await readFile(file, 'utf8');
  assert.equal(raw.includes('sensitive-token'), false);
  assert.deepEqual(await store.load(), session);
  const wrongKeyStore = new EncryptedSessionStore(file, Buffer.alloc(32, 8));
  await assert.rejects(wrongKeyStore.load(), /tidak dapat dibaca/i);
});
