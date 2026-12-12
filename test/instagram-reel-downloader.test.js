import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  downloadInstagramReel,
  normalizePublicReelUrl,
  runBridge
} from '../src/lib/instagram-reel-downloader.js';

test('normalizes public Instagram Reel URLs and strips tracking parameters', () => {
  assert.equal(
    normalizePublicReelUrl('https://www.instagram.com/reel/AbC_123/?igsh=tracking'),
    'https://www.instagram.com/reel/AbC_123/'
  );
});

test('rejects non-Instagram URLs, non-Reel paths and credentials', () => {
  for (const value of [
    'https://example.com/reel/abc/',
    'https://www.instagram.com/p/abc/',
    'https://www.instagram.com/stories/user/123/',
    'https://user:pass@www.instagram.com/reel/abc/'
  ]) assert.throws(() => normalizePublicReelUrl(value));
});

test('downloads locally through the injected bridge and removes temporary media after buffering', async () => {
  let outputDirectory;
  const result = await downloadInstagramReel('https://instagram.com/reel/abc123/', {
    cooldownMs: 0,
    maxBytes: 1024,
    pythonBin: 'python3',
    run: async request => {
      outputDirectory = request.output_dir;
      const filePath = path.join(outputDirectory, 'abc123.mp4');
      await writeFile(filePath, Buffer.from('local-video'));
      return { file_path: filePath, title: 'Owned Reel' };
    }
  });
  assert.equal(result.fileName, 'abc123.mp4');
  assert.equal(result.mimeType, 'video/mp4');
  assert.equal(result.buffer.toString(), 'local-video');
  assert.equal(result.title, 'Owned Reel');
  await assert.rejects(access(outputDirectory));
});

test('rejects a bridge result that exceeds the configured media limit', async () => {
  await assert.rejects(
    downloadInstagramReel('https://instagram.com/reel/abc123/', {
      cooldownMs: 0,
      maxBytes: 4,
      run: async request => {
        const filePath = path.join(request.output_dir, 'too-large.mp4');
        await writeFile(filePath, Buffer.from('larger-than-limit'));
        return { file_path: filePath };
      }
    }),
    /melebihi batas ukuran/
  );
});


test('reports an actionable setup message when the Python executable is missing', async () => {
  await assert.rejects(
    runBridge({ url: 'https://www.instagram.com/reel/abc123/', output_dir: '/tmp', max_bytes: 1024 }, {
      pythonBin: '/definitely/missing/autopilot-python',
      timeoutMs: 1000
    }),
    /npm run setup:python.*PYTHON_BIN/i
  );
});
