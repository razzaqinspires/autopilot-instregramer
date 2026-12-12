import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const STATE_FILE = path.resolve('data/private/instagram-auth-state.json');
const BASE_COOLDOWN_MS = 120_000;
const MAX_COOLDOWN_MS = 30 * 60_000;

const initialState = () => ({
  schemaVersion: 1,
  lastSuccessfulProvider: null,
  blocked: null,
  providers: {
    igflare: { failures: 0, cooldownUntil: 0, lastSuccessAt: null, lastFailureAt: null, lastErrorCode: null },
    instagrapi: { failures: 0, cooldownUntil: 0, lastSuccessAt: null, lastFailureAt: null, lastErrorCode: null }
  },
  updatedAt: new Date().toISOString()
});

export function providerErrorCode(error) {
  return error?.code || error?.errorCode || null;
}

export function isSecurityStop(error) {
  const code = providerErrorCode(error);
  const name = error?.cause?.name || error?.name || '';
  return code === 'AUTH_STOP' || [
    'ChallengeRequiredError', 'CaaTwoFactorRequiredError', 'TwoFactorRequiredError',
    'InvalidVerificationCodeError', 'BadPasswordError', 'AccountSuspendedError',
    'FeedbackRequiredError', 'SentryBlockError', 'PleaseWaitError', 'RateLimitError'
  ].includes(name) || /checkpoint|challenge_required|two.factor|feedback.required|sentry.block|please.wait|rate.limit/i.test(String(error?.message || ''));
}

function isSessionMiss(error) {
  return ['SESSION_MISSING', 'SESSION_INVALID', 'PROVIDER_UNAVAILABLE', 'SESSION_STORE_UNREADABLE'].includes(providerErrorCode(error))
    || /sessionunavailableerror|loginrequirederror/i.test(String(error?.message || ''));
}

function isProviderUnavailable(error) {
  return ['PROVIDER_UNAVAILABLE', 'SESSION_STORE_UNREADABLE'].includes(providerErrorCode(error));
}

export function createInstagramAuthOrchestrator({
  igflare,
  instagrapi,
  stateFile = STATE_FILE,
  now = () => Date.now(),
  random = Math.random
}) {
  let statePromise;

  async function loadState() {
    if (!statePromise) {
      statePromise = (async () => {
        try {
          const parsed = JSON.parse(await readFile(stateFile, 'utf8'));
          const fresh = initialState();
          if (parsed?.schemaVersion !== 1) return fresh;
          return {
            ...fresh,
            ...parsed,
            providers: {
              igflare: { ...fresh.providers.igflare, ...(parsed.providers?.igflare || {}) },
              instagrapi: { ...fresh.providers.instagrapi, ...(parsed.providers?.instagrapi || {}) }
            }
          };
        } catch (error) {
          if (error.code === 'ENOENT') return initialState();
          throw new Error('Instagram provider state rusak atau tidak dapat dibaca; file dipertahankan.', { cause: error });
        }
      })();
    }
    return statePromise;
  }

  async function saveState(state) {
    state.updatedAt = new Date(now()).toISOString();
    await mkdir(path.dirname(stateFile), { recursive: true, mode: 0o700 });
    await writeFile(stateFile, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
    await chmod(stateFile, 0o600).catch(() => {});
  }

  async function recordSuccess(provider, result) {
    const state = await loadState();
    const record = state.providers[provider];
    record.failures = 0;
    record.cooldownUntil = 0;
    record.lastSuccessAt = new Date(now()).toISOString();
    record.lastErrorCode = null;
    state.lastSuccessfulProvider = provider;
    state.blocked = null;
    await saveState(state);
    return { ...result, provider };
  }

  async function recordFailure(provider, error) {
    const state = await loadState();
    const record = state.providers[provider];
    record.failures += 1;
    record.lastFailureAt = new Date(now()).toISOString();
    record.lastErrorCode = providerErrorCode(error) || error?.name || 'UNKNOWN';
    const exponent = Math.min(record.failures - 1, 8);
    const ceiling = Math.min(MAX_COOLDOWN_MS, BASE_COOLDOWN_MS * (2 ** exponent));
    const jitter = 0.75 + (Math.max(0, Math.min(0.999999, random())) * 0.5);
    record.cooldownUntil = now() + Math.floor(ceiling * jitter);
    if (isSecurityStop(error)) {
      state.blocked = {
        provider,
        code: record.lastErrorCode,
        at: new Date(now()).toISOString(),
        requiresManualReview: true
      };
    }
    await saveState(state);
  }

  async function ensureNotBlocked() {
    const state = await loadState();
    if (state.blocked?.requiresManualReview) {
      throw new Error(
        `Autentikasi Instagram dikunci setelah ${state.blocked.code} pada provider ${state.blocked.provider}. Selesaikan pemeriksaan melalui aplikasi Instagram resmi; jangan ulangi login sebelum status akun dipastikan.`
      );
    }
  }

  async function providerCoolingDown(provider) {
    const state = await loadState();
    return Number(state.providers[provider].cooldownUntil || 0) > now();
  }

  async function getStatus() {
    await ensureNotBlocked();
    try {
      const result = await igflare.status();
      return await recordSuccess('igflare', result);
    } catch (error) {
      if (isSecurityStop(error)) {
        await recordFailure('igflare', error);
        throw error;
      }
      if (!isSessionMiss(error)) throw error;
    }
    const result = await instagrapi.status();
    return recordSuccess('instagrapi', result);
  }

  async function login() {
    await ensureNotBlocked();
    const cooling = await providerCoolingDown('igflare');
    let igflareUnavailable = cooling;
    if (!cooling) {
      try {
        if (await igflare.available()) {
          const result = await igflare.login();
          return await recordSuccess('igflare', result);
        }
        igflareUnavailable = true;
      } catch (error) {
        if (isProviderUnavailable(error)) {
          igflareUnavailable = true;
        } else {
          await recordFailure('igflare', error);
          throw error;
        }
      }
    }
    if (!igflareUnavailable) {
      throw new Error('IgFlare gagal tanpa status fallback yang aman; provider berikutnya tidak dijalankan.');
    }
    if (await providerCoolingDown('instagrapi')) {
      throw new Error('IgFlare tidak tersedia dan Instagrapi masih dalam cooldown. Tunggu sebelum mencoba lagi.');
    }
    try {
      const result = await instagrapi.login();
      return await recordSuccess('instagrapi', result);
    } catch (error) {
      await recordFailure('instagrapi', error);
      throw error;
    }
  }

  async function publish(type, input) {
    const profile = await getStatus();
    if (profile.provider === 'igflare') {
      try {
        const result = type === 'reel'
          ? await igflare.publishReel(input)
          : await igflare.publishImage(input);
        return { ...result, provider: 'igflare' };
      } catch (error) {
        if (providerErrorCode(error) === 'PUBLISH_UNCERTAIN') {
          await recordFailure('igflare', error);
        }
        throw error;
      }
    }
    return type === 'reel'
      ? instagrapi.publishReel(input)
      : instagrapi.publishImage(input);
  }

  async function getStatusSnapshot() {
    const state = await loadState();
    const nowValue = now();
    const providers = {};
    for (const name of ['igflare', 'instagrapi']) {
      const record = state.providers[name];
      providers[name] = {
        failures: record.failures,
        cooldownSeconds: Math.max(0, Math.ceil((record.cooldownUntil - nowValue) / 1000)),
        lastSuccessAt: record.lastSuccessAt,
        lastFailureAt: record.lastFailureAt,
        lastErrorCode: record.lastErrorCode
      };
    }
    return {
      lastSuccessfulProvider: state.lastSuccessfulProvider,
      blocked: state.blocked,
      providers
    };
  }

  return { getStatus, login, publish, getStatusSnapshot };
}
