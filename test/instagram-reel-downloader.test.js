import test from 'node:test';
import assert from 'node:assert/strict';
import {
  downloadInstagramReel,
  extractReelVideoUrl,
  normalizePublicReelUrl
} from '../src/lib/instagram-reel-downloader.js';

test('normalizes public Instagram Reel URLs and strips tracking parameters', () => {
  assert.equal(
    normalizePublicReelUrl('https://instagram.com/reel/ABC_123/?igsh=tracking#fragment'),
    'https://www.instagram.com/reel/ABC_123/'
  );
  assert.equal(
    normalizePublicReelUrl('https://m.instagram.com/reels/XYZ-9/'),
    'https://www.instagram.com/reels/XYZ-9/'
  );
});

test('rejects non-Reel, non-Instagram, credentialed and local URLs', () => {
  assert.throws(() => normalizePublicReelUrl('https://www.instagram.com/p/ABC123/'), /harus menuju Reel publik/);
  assert.throws(() => normalizePublicReelUrl('https://example.com/reel/ABC123/'), /instagram.com/);
  assert.throws(() => normalizePublicReelUrl('https://user:pass@instagram.com/reel/ABC123/'), /kredensial/);
  assert.throws(() => normalizePublicReelUrl('https://instagram.com:8443/reel/ABC123/'), /port khusus/);
});

test('extracts only the documented data.url media field', () => {
  assert.equal(extractReelVideoUrl({ success: true, data: { url: 'https://cdn.example.com/reel.mp4' } }), 'https://cdn.example.com/reel.mp4');
  assert.equal(extractReelVideoUrl({ success: true, data: { video_url: 'https://cdn.example.com/reel.mp4' } }), null);
  assert.equal(extractReelVideoUrl({ success: false, error: 'failed' }), null);
});

test('downloads a public Reel through the configured API and returns an MP4 buffer', async () => {
  const calls = [];
  const fetchImpl = async (input, options) => {
    const url = new URL(String(input));
    calls.push({ url, options });
    if (url.hostname === 'api.example.com') {
      assert.equal(url.searchParams.get('url'), 'https://www.instagram.com/reel/ABC_123/');
      assert.equal(options.headers.cookie, undefined);
      return new Response(JSON.stringify({
        success: true,
        data: { url: 'https://cdn.example.com/video.mp4?signature=token' }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(Buffer.from('video-binary'), {
      status: 200,
      headers: { 'content-type': 'video/mp4', 'content-length': '12' }
    });
  };

  const result = await downloadInstagramReel(
    'https://instagram.com/reel/ABC_123/?share=tracking',
    {
      endpoint: 'https://api.example.com/api/instagram',
      maxBytes: 1024,
      timeoutMs: 5000,
      cooldownMs: 0,
      fetchImpl
    }
  );

  assert.equal(result.mimeType, 'video/mp4');
  assert.equal(result.fileName, 'instagram-reel-ABC_123.mp4');
  assert.deepEqual(result.buffer, Buffer.from('video-binary'));
  assert.equal(result.bytes, 12);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.redirect, 'manual');
});

test('rejects a missing API endpoint and non-HTTPS endpoint before network access', async () => {
  let called = false;
  const fetchImpl = async () => {
    called = true;
    throw new Error('fetch should not be called');
  };
  await assert.rejects(
    downloadInstagramReel('https://instagram.com/reel/ABC123/', {
      endpoint: '',
      fetchImpl,
      cooldownMs: 0
    }),
    /belum dikonfigurasi/
  );
  await assert.rejects(
    downloadInstagramReel('https://instagram.com/reel/ABC123/', {
      endpoint: 'http://api.example.com/api/instagram',
      fetchImpl,
      cooldownMs: 0
    }),
    /HTTPS/
  );
  assert.equal(called, false);
});

test('rejects a response above MAX_MEDIA_MB without retaining its bytes', async () => {
  const fetchImpl = async input => {
    const url = new URL(String(input));
    if (url.hostname === 'api.example.com') {
      return new Response(JSON.stringify({
        success: true,
        data: { url: 'https://cdn.example.com/video.mp4' }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(Buffer.from('video-binary'), {
      status: 200,
      headers: { 'content-type': 'video/mp4', 'content-length': '12' }
    });
  };
  await assert.rejects(
    downloadInstagramReel('https://instagram.com/reel/ABC123/', {
      endpoint: 'https://api.example.com/api/instagram',
      maxBytes: 5,
      timeoutMs: 5000,
      cooldownMs: 0,
      fetchImpl
    }),
    /melebihi batas MAX_MEDIA_MB/
  );
});

test('rejects non-video responses and cross-origin redirects from the API endpoint', async () => {
  const badMimeFetch = async input => {
    const url = new URL(String(input));
    if (url.hostname === 'api.example.com') {
      return new Response(JSON.stringify({
        success: true,
        data: { url: 'https://cdn.example.com/file.bin' }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(Buffer.from('not-video'), {
      status: 200, headers: { 'content-type': 'application/octet-stream' }
    });
  };
  await assert.rejects(
    downloadInstagramReel('https://instagram.com/reel/ABC123/', {
      endpoint: 'https://api.example.com/api/instagram',
      cooldownMs: 0,
      fetchImpl: badMimeFetch
    }),
    /video\/mp4/
  );

  const redirectFetch = async () => new Response(null, {
    status: 302,
    headers: { location: 'https://other.example.com/api/instagram' }
  });
  await assert.rejects(
    downloadInstagramReel('https://instagram.com/reel/ABC123/', {
      endpoint: 'https://api.example.com/api/instagram',
      cooldownMs: 0,
      fetchImpl: redirectFetch
    }),
    /domain lain/
  );
});

test('enforces cooldown and a single concurrent download', async () => {
  const responseReady = {};
  responseReady.promise = new Promise(resolve => { responseReady.resolve = resolve; });
  let releaseFetch;
  const fetchImpl = async input => {
    const url = new URL(String(input));
    if (url.hostname === 'api.example.com') {
      await responseReady.promise;
      return new Response(JSON.stringify({
        success: true,
        data: { url: 'https://cdn.example.com/video.mp4' }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(Buffer.from('video'), {
      status: 200, headers: { 'content-type': 'video/mp4' }
    });
  };
  const first = downloadInstagramReel('https://instagram.com/reel/ABC123/', {
    endpoint: 'https://api.example.com/api/instagram',
    timeoutMs: 5000,
    cooldownMs: 30000,
    fetchImpl
  });
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(
    downloadInstagramReel('https://instagram.com/reel/DEF456/', {
      endpoint: 'https://api.example.com/api/instagram',
      cooldownMs: 30000,
      fetchImpl
    }),
    /Masih ada proses download/
  );
  responseReady.resolve();
  await first;
});
