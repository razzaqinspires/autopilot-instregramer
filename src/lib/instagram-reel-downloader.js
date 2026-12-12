import { isIP } from 'node:net';
import { config } from '../config.js';

const REQUEST_TIMEOUT_MS = 45_000;
const DOWNLOAD_COOLDOWN_MS = 30_000;
const MAX_REDIRECTS = 4;

let lastDownloadStartedAt = 0;
let downloadInProgress = false;

function publicHttpsUrl(value, label) {
  let parsed;
  try {
    parsed = new URL(String(value));
  } catch {
    throw new Error(label + ' bukan URL yang valid.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !hostname) {
    throw new Error(label + ' harus menggunakan HTTPS tanpa kredensial.');
  }
  if (
    isIP(hostname) ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.lan') ||
    hostname.endsWith('.test')
  ) {
    throw new Error(label + ' harus menggunakan hostname publik.');
  }
  return parsed;
}

export function normalizePublicReelUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl).trim());
  } catch {
    throw new Error('URL Instagram tidak valid.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (!['instagram.com', 'm.instagram.com'].includes(hostname)) {
    throw new Error('Hanya URL dari instagram.com yang diterima.');
  }
  if (parsed.username || parsed.password || parsed.port) {
    throw new Error('URL Instagram tidak boleh berisi kredensial atau port khusus.');
  }
  if (!/^\/(?:reel|reels)\/[A-Za-z0-9_-]+\/?$/i.test(parsed.pathname)) {
    throw new Error('URL harus menuju Reel publik (/reel/ atau /reels/), bukan profil, Story, atau post foto.');
  }

  parsed.protocol = 'https:';
  parsed.hostname = 'www.instagram.com';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

export function extractReelVideoUrl(payload) {
  const value = payload?.data?.url;
  if (typeof value !== 'string' || !value.trim()) return null;
  return value.trim();
}

async function fetchWithSafeRedirects(fetchImpl, rawUrl, {
  signal,
  headers,
  sameOrigin = false
} = {}) {
  let current = publicHttpsUrl(rawUrl, 'URL request');
  const initialOrigin = current.origin;

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const response = await fetchImpl(current, {
      method: 'GET',
      redirect: 'manual',
      headers,
      signal
    });

    if (![301, 302, 303, 307, 308].includes(response.status)) return response;

    const location = response.headers?.get('location');
    if (!location) throw new Error('Server mengembalikan redirect tanpa Location.');
    const next = publicHttpsUrl(new URL(location, current).toString(), 'URL redirect');
    if (sameOrigin && next.origin !== initialOrigin) {
      throw new Error('Redirect endpoint downloader menuju domain lain; permintaan dihentikan.');
    }
    await response.body?.cancel().catch(() => {});
    current = next;
  }

  throw new Error('Terlalu banyak redirect dari endpoint downloader.');
}

async function readLimitedVideo(response, maxBytes) {
  if (!response.body) throw new Error('Response video kosong.');
  const contentType = String(response.headers?.get('content-type') || '')
    .split(';')[0].trim().toLowerCase();
  if (contentType !== 'video/mp4') {
    throw new Error('Endpoint tidak mengembalikan video/mp4.');
  }

  const contentLength = Number(response.headers?.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error('Ukuran Reel melebihi batas MAX_MEDIA_MB.');
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error('Ukuran Reel melebihi batas MAX_MEDIA_MB.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) throw new Error('Endpoint mengembalikan file video kosong.');
  return Buffer.concat(chunks, total);
}

function safeApiError(payload, status) {
  const raw = payload?.error || payload?.message || 'HTTP ' + status;
  return String(raw).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 180);
}

export async function downloadInstagramReel(rawUrl, {
  endpoint = config.instagram.reelApiUrl,
  maxBytes = config.maxMediaBytes,
  timeoutMs = REQUEST_TIMEOUT_MS,
  cooldownMs = DOWNLOAD_COOLDOWN_MS,
  fetchImpl = globalThis.fetch
} = {}) {
  const reelUrl = normalizePublicReelUrl(rawUrl);
  if (!String(endpoint || '').trim()) {
    throw new Error('Downloader belum dikonfigurasi. Deploy ig-vid-downloader ke Vercel milik Anda, lalu isi IG_REEL_API_URL di .env.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('Runtime Node.js tidak menyediakan fetch; gunakan Node.js 20 atau lebih baru.');
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new Error('MAX_MEDIA_MB harus lebih besar dari nol.');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120_000) {
    throw new Error('Timeout downloader harus 1000 sampai 120000 ms.');
  }

  const endpointUrl = publicHttpsUrl(endpoint, 'IG_REEL_API_URL');
  const now = Date.now();
  const remaining = lastDownloadStartedAt + cooldownMs - now;
  if (downloadInProgress) {
    throw new Error('Masih ada proses download Reel yang berjalan. Tunggu hingga selesai.');
  }
  if (cooldownMs > 0 && lastDownloadStartedAt && remaining > 0) {
    throw new Error('Cooldown downloader aktif. Coba lagi dalam ' + Math.ceil(remaining / 1000) + ' detik.');
  }

  downloadInProgress = true;
  if (cooldownMs > 0) lastDownloadStartedAt = now;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('Timeout saat mengunduh Reel.')), timeoutMs);
  timeout.unref?.();

  try {
    endpointUrl.searchParams.set('url', reelUrl);
    const apiResponse = await fetchWithSafeRedirects(fetchImpl, endpointUrl, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
      sameOrigin: true
    });

    const apiText = await apiResponse.text();
    if (Buffer.byteLength(apiText) > 128 * 1024) {
      throw new Error('Response API terlalu besar dan ditolak.');
    }

    let payload;
    try {
      payload = JSON.parse(apiText);
    } catch {
      throw new Error('Endpoint Reel API tidak mengembalikan JSON yang valid.');
    }
    if (!apiResponse.ok || payload?.success === false) {
      throw new Error('Reel API menolak permintaan: ' + safeApiError(payload, apiResponse.status));
    }

    const mediaUrl = extractReelVideoUrl(payload);
    if (!mediaUrl) throw new Error('Response Reel API tidak berisi data.url.');
    const mediaResponse = await fetchWithSafeRedirects(fetchImpl, mediaUrl, {
      signal: controller.signal,
      headers: { accept: 'video/mp4' }
    });
    if (!mediaResponse.ok) {
      throw new Error('Gagal mengambil video dari CDN: HTTP ' + mediaResponse.status);
    }

    const buffer = await readLimitedVideo(mediaResponse, maxBytes);
    const shortcode = new URL(reelUrl).pathname.match(/\/([A-Za-z0-9_-]+)\/?$/)?.[1] || 'reel';
    return {
      buffer,
      mimeType: 'video/mp4',
      fileName: 'instagram-reel-' + shortcode + '.mp4',
      bytes: buffer.length
    };
  } catch (error) {
    if (error?.name === 'AbortError' || controller.signal.aborted) {
      throw new Error('Download Reel melewati batas waktu atau dibatalkan.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    downloadInProgress = false;
  }
}
