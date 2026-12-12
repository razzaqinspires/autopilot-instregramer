import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from '../config.js';

const DEFAULT_SESSION_FILE = './data/private/igflare-session.enc';
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
const IGFLARE_VERSION = '0.1.0';

export class IgFlareProviderError extends Error {
  constructor(code, message, cause) {
    super(message, cause ? { cause } : undefined);
    this.name = 'IgFlareProviderError';
    this.code = code;
  }
}

function encryptionKey() {
  const secret = String(config.instagram.sessionEncryptionKey || '').trim();
  if (secret.length < 32) {
    throw new IgFlareProviderError(
      'PROVIDER_UNAVAILABLE',
      'IgFlare belum aktif: IG_SESSION_ENCRYPTION_KEY wajib diisi minimal 32 karakter.'
    );
  }
  return scryptSync(secret, `autopilot:igflare:${config.instagram.username.toLowerCase()}`, 32);
}

function secureDirectory(filePath) {
  return mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
    .then(() => chmod(path.dirname(filePath), 0o700).catch(() => {}));
}

export class EncryptedSessionStore {
  constructor(filePath, key) {
    this.filePath = filePath;
    this.key = key;
  }

  async load() {
    if (!existsSync(this.filePath)) return null;
    try {
      const envelope = JSON.parse(await readFile(this.filePath, 'utf8'));
      if (envelope.version !== 1) throw new Error('Unsupported encrypted session version');
      const iv = Buffer.from(envelope.iv, 'base64');
      const tag = Buffer.from(envelope.tag, 'base64');
      const ciphertext = Buffer.from(envelope.data, 'base64');
      if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid encrypted session envelope');
      const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return JSON.parse(plaintext.toString('utf8'));
    } catch (error) {
      throw new IgFlareProviderError(
        'SESSION_STORE_UNREADABLE',
        'Sesi IgFlare terenkripsi tidak dapat dibaca. File dipertahankan dan tidak ditimpa.',
        error
      );
    }
  }

  async save(session) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const plaintext = Buffer.from(JSON.stringify(session), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const envelope = JSON.stringify({
      version: 1,
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: ciphertext.toString('base64')
    });
    await secureDirectory(this.filePath);
    const temporary = `${this.filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      await writeFile(temporary, envelope, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await rename(temporary, this.filePath);
      await chmod(this.filePath, 0o600).catch(() => {});
    } finally {
      await import('node:fs/promises').then(fs => fs.unlink(temporary).catch(() => {}));
    }
  }
}

let modulePromise;
async function loadIgFlare() {
  try {
    modulePromise ??= import('igflare');
    return await modulePromise;
  } catch (error) {
    modulePromise = null;
    throw new IgFlareProviderError(
      'PROVIDER_UNAVAILABLE',
      'Paket IgFlare tidak tersedia. Jalankan npm install untuk memasang dependency.',
      error
    );
  }
}

async function createClient() {
  const key = encryptionKey();
  const { IgFlare } = await loadIgFlare();
  const sessionFile = path.resolve(config.instagram.igflareSessionFile || DEFAULT_SESSION_FILE);
  const store = new EncryptedSessionStore(sessionFile, key);
  try {
    return await IgFlare.fromStore(store, { retry: false });
  } catch (error) {
    if (error instanceof IgFlareProviderError) throw error;
    throw new IgFlareProviderError('SESSION_STORE_UNREADABLE', 'Sesi IgFlare gagal dimuat.', error);
  }
}

function normalizeProfile(account, client, action) {
  const value = (key, fallback = null) => account?.[key] ?? fallback;
  return {
    ok: true,
    authenticated: true,
    username: value('username', config.instagram.username),
    user_id: String(value('pk', client.session.auth.userId || '')),
    full_name: value('full_name', ''),
    biography: value('biography', ''),
    profile_pic_url: value('profile_pic_url'),
    follower_count: Number(value('follower_count', 0)) || 0,
    following_count: Number(value('following_count', 0)) || 0,
    media_count: Number(value('media_count', 0)) || 0,
    is_private: Boolean(value('is_private', false)),
    is_verified: Boolean(value('is_verified', false)),
    external_url: value('external_url', ''),
    session_saved: true,
    session_validation: 'igflare-account.me',
    provider: 'igflare',
    provider_version: IGFLARE_VERSION,
    app_version: client.session.profile.appVersion,
    checked_at: new Date().toISOString(),
    action
  };
}

export async function igFlareAvailable() {
  try {
    encryptionKey();
    await loadIgFlare();
    return true;
  } catch {
    return false;
  }
}

export async function validateIgFlareSession() {
  const client = await createClient();
  if (!client.session?.auth?.userId) {
    throw new IgFlareProviderError('SESSION_MISSING', 'Sesi IgFlare belum tersedia.');
  }
  try {
    const account = await client.account.me();
    return normalizeProfile(account, client, 'status');
  } catch (error) {
    const name = error?.name || error?.constructor?.name || 'Error';
    if (name === 'LoginRequiredError') {
      throw new IgFlareProviderError('SESSION_INVALID', 'Sesi IgFlare tidak lagi valid.', error);
    }
    throw error;
  }
}

export async function loginIgFlare() {
  if (!config.instagram.username || !config.instagram.password) {
    throw new IgFlareProviderError('PROVIDER_UNAVAILABLE', 'IG_USERNAME dan IG_PASSWORD belum dikonfigurasi.');
  }
  const client = await createClient();
  if (client.session?.auth?.userId) {
    try {
      const account = await client.account.me();
      return normalizeProfile(account, client, 'session');
    } catch (error) {
      const name = error?.name || error?.constructor?.name || 'Error';
      if (!['LoginRequiredError'].includes(name)) throw error;
    }
  }
  try {
    await client.login({
      username: config.instagram.username,
      password: config.instagram.password
    });
    const account = await client.account.me();
    return normalizeProfile(account, client, 'login');
  } catch (error) {
    const name = error?.name || error?.constructor?.name || 'Error';
    const httpStatus = Number(error?.statusCode ?? error?.status ?? error?.response?.status ?? 0);
    const rateLimitResponse = httpStatus === 429
      || /(?:http|status(?:\\s+code)?)\\s*[:=]?\\s*429\\b/i.test(String(error?.message || ''));
    if (['RateLimitError', 'PleaseWaitError'].includes(name) || rateLimitResponse) {
      throw new IgFlareProviderError(
        'RATE_LIMIT',
        'IgFlare menerima pembatasan permintaan. Semua provider harus menunggu cooldown.',
        error
      );
    }
    const securityErrors = new Set([
      'ChallengeRequiredError', 'CaaTwoFactorRequiredError', 'TwoFactorRequiredError',
      'InvalidVerificationCodeError', 'BadPasswordError', 'AccountSuspendedError',
      'FeedbackRequiredError', 'SentryBlockError'
    ]);
    if (securityErrors.has(name)) {
      throw new IgFlareProviderError('AUTH_STOP', `IgFlare menghentikan autentikasi: ${name}. Selesaikan pemeriksaan akun di aplikasi Instagram resmi.`, error);
    }
    throw new IgFlareProviderError('AUTH_FAILED', `Autentikasi IgFlare gagal (${name}). Tidak ada fallback login otomatis untuk error yang belum diklasifikasikan.`, error);
  }
}

function runFfmpeg(args, maxOutput = MAX_MEDIA_BYTES) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    const chunks = [];
    let size = 0;
    let stderr = '';
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > maxOutput) {
        child.kill('SIGTERM');
        reject(new Error('Output konversi media melewati batas ukuran.'));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on('data', chunk => { if (stderr.length < 2000) stderr += chunk.toString().slice(0, 2000 - stderr.length); });
    child.on('error', error => reject(new Error(`FFmpeg tidak dapat dijalankan: ${error.message}`)));
    child.on('close', code => code === 0
      ? resolve(Buffer.concat(chunks))
      : reject(new Error(`FFmpeg gagal (exit ${code}): ${stderr.slice(-500)}`)));
  });
}

async function jpegBytes(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (['.jpg', '.jpeg'].includes(ext)) return readFile(filePath);
  return runFfmpeg(['-v', 'error', '-i', filePath, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1']);
}

async function getAuthenticatedClient() {
  const client = await createClient();
  if (!client.session?.auth?.userId) throw new IgFlareProviderError('SESSION_MISSING', 'Sesi IgFlare tidak tersedia.');
  await client.account.me();
  return client;
}

export async function publishIgFlareImage({ filePath, caption }) {
  const client = await getAuthenticatedClient();
  const jpeg = await jpegBytes(filePath);
  try {
    const media = await client.upload.photo(jpeg, { caption });
    return { ok: true, provider: 'igflare', media_id: String(media.pk), code: media.code || null,
      url: media.code ? `https://www.instagram.com/p/${media.code}/` : null };
  } catch (error) {
    throw new IgFlareProviderError('PUBLISH_UNCERTAIN', 'Upload IgFlare gagal atau status publikasinya belum dapat dipastikan. Periksa profil Instagram sebelum mencoba ulang.', error);
  }
}

export async function publishIgFlareReel({ filePath, caption }) {
  const client = await getAuthenticatedClient();
  const mp4 = await readFile(filePath);
  if (mp4.length > MAX_MEDIA_BYTES) throw new Error('Video melebihi batas ukuran provider IgFlare.');
  const cover = await runFfmpeg(['-v', 'error', '-ss', '0.5', '-i', filePath, '-frames:v', '1',
    '-vf', 'scale=min(720\,iw):-2', '-q:v', '3', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1']);
  try {
    const media = await client.upload.reel(mp4, cover, { caption });
    return { ok: true, provider: 'igflare', media_id: String(media.pk), code: media.code || null,
      url: media.code ? `https://www.instagram.com/reel/${media.code}/` : null };
  } catch (error) {
    throw new IgFlareProviderError('PUBLISH_UNCERTAIN', 'Upload Reel IgFlare gagal atau status publikasinya belum dapat dipastikan. Periksa profil Instagram sebelum mencoba ulang.', error);
  }
}
