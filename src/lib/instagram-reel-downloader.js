import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';

const bridgePath = path.resolve('python/reel_download_bridge.py');
const TIMEOUT_MS = 120_000;
const COOLDOWN_MS = 30_000;
let lastStartedAt = 0;
let inFlight = false;

export function normalizePublicReelUrl(rawUrl) {
  let parsed;
  try { parsed = new URL(String(rawUrl).trim()); }
  catch { throw new Error('URL Instagram tidak valid.'); }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (!['instagram.com', 'm.instagram.com'].includes(host) || parsed.username || parsed.password || parsed.port) {
    throw new Error('Hanya URL HTTPS Instagram yang valid yang diterima.');
  }
  if (!/^\/(?:reel|reels)\/[A-Za-z0-9_-]+\/?$/i.test(parsed.pathname)) {
    throw new Error('URL harus menuju Reel Instagram, bukan profil, Story, atau postingan foto.');
  }
  parsed.protocol = 'https:';
  parsed.hostname = 'www.instagram.com';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function resolvePython() {
  const configured = String(config.instagram.pythonBin || '').trim();
  if (/\\s+[A-Za-z_][A-Za-z0-9_]*=/.test(configured)) {
    throw new Error('Konfigurasi PYTHON_BIN tidak valid: pisahkan setiap variabel .env ke baris tersendiri. PYTHON_BIN hanya boleh berisi path executable Python.');
  }
  const venv = path.resolve('.venv/bin/python');
  if ((!configured || ['python', 'python3'].includes(configured)) && existsSync(venv)) return venv;
  return configured || 'python3';
}

function safeChildEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(IG_|WHATSAPP_|OWNER_NUMBER$|PAIRING_NUMBER$|.*TOKEN$|.*SECRET$|.*PASSWORD$|.*COOKIE$)/i.test(key)) {
      delete env[key];
    }
  }
  return env;
}

export function runBridge(request, { pythonBin, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, [bridgePath], {
      cwd: process.cwd(),
      env: safeChildEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 1500).unref?.();
    }, timeoutMs);
    timer.unref?.();
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (Buffer.byteLength(stdout) > 64 * 1024) {
        child.kill('SIGTERM');
        finish(new Error('Downloader bridge returned excessive output.'));
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      if (stderr.length < 4000) stderr += chunk.slice(0, 4000 - stderr.length);
    });
    child.on('error', error => {
      if (error.code === 'ENOENT') {
        finish(new Error(
          'Interpreter Python tidak ditemukan (' + pythonBin + '). Jalankan npm run setup:python dari folder proyek. Pastikan PYTHON_BIN di .env hanya berisi satu path, misalnya PYTHON_BIN=./.venv/bin/python, dan setiap variabel .env berada di baris terpisah.'
        ));
        return;
      }
      finish(new Error('Tidak dapat menjalankan Python downloader: ' + error.message));
    });
    child.on('close', code => {
      if (settled) return;
      let result;
      try { result = JSON.parse(stdout.trim().split('\n').at(-1)); }
      catch { finish(new Error('Downloader lokal gagal memberikan hasil JSON. ' + stderr.slice(-300))); return; }
      if (code !== 0 || !result.ok) {
        finish(new Error(result.error || stderr.slice(-400) || 'Download Reel gagal.'));
        return;
      }
      finish(null, result);
    });
    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE') finish(new Error('Gagal mengirim permintaan ke downloader: ' + error.message));
    });
    child.stdin.end(JSON.stringify(request));
  });
}

export async function downloadInstagramReel(rawUrl, {
  maxBytes = config.maxMediaBytes,
  timeoutMs = TIMEOUT_MS,
  cooldownMs = COOLDOWN_MS,
  pythonBin = resolvePython(),
  run = runBridge
} = {}) {
  const url = normalizePublicReelUrl(rawUrl);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('MAX_MEDIA_MB harus lebih besar dari nol.');
  if (inFlight) throw new Error('Download Reel lain masih berjalan. Tunggu hingga selesai.');
  const remaining = lastStartedAt + cooldownMs - Date.now();
  if (cooldownMs > 0 && lastStartedAt && remaining > 0) {
    throw new Error('Cooldown downloader aktif. Coba lagi dalam ' + Math.ceil(remaining / 1000) + ' detik.');
  }

  inFlight = true;
  if (cooldownMs > 0) lastStartedAt = Date.now();
  let directory;
  try {
    directory = await mkdtemp(path.join(os.tmpdir(), 'autopilot-reel-'));
    const result = await run({
      url,
      output_dir: directory,
      max_bytes: maxBytes
    }, { pythonBin, timeoutMs });
    const filePath = path.resolve(result.file_path || '');
    if (path.dirname(filePath) !== path.resolve(directory)) {
      throw new Error('Downloader mengembalikan path di luar direktori sementara.');
    }
    const info = await stat(filePath);
    if (!info.isFile() || info.size < 1 || info.size > maxBytes) {
      throw new Error('File Reel kosong atau melebihi batas ukuran.');
    }
    const buffer = await readFile(filePath);
    return {
      buffer,
      fileName: path.basename(filePath),
      bytes: buffer.length,
      mimeType: filePath.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4',
      title: result.title || ''
    };
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
    inFlight = false;
  }
}
