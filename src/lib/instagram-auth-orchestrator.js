import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const STATE_FILE = path.resolve('data/private/instagram-auth-state.json');
const BASE_COOLDOWN_MS = 120_000;
const MAX_COOLDOWN_MS = 30 * 60_000;
const RATE_LIMIT_COOLDOWN_MS = 5 * 60_000;
const PROVIDER_ORDER = ['igflare', 'instagrapi'];
const SECURITY_ERRORS = new Set([
  'ChallengeRequiredError', 'CaaTwoFactorRequiredError', 'TwoFactorRequiredError',
  'InvalidVerificationCodeError', 'BadPasswordError', 'AccountSuspendedError',
  'FeedbackRequiredError', 'SentryBlockError'
]);
const RATE_LIMIT_ERRORS = new Set(['PleaseWaitError', 'RateLimitError']);

const initialState = () => ({
  schemaVersion: 1,
  lastSuccessfulProvider: null,
  blocked: null,
  rateLimitedUntil: 0,
  publishBlocked: null,
  providers: Object.fromEntries(PROVIDER_ORDER.map(name => [name, {
    failures: 0, cooldownUntil: 0, lastSuccessAt: null, lastFailureAt: null, lastErrorCode: null
  }])),
  updatedAt: new Date().toISOString()
});

export function providerErrorCode(error) {
  return error?.code || error?.cause?.code || error?.errorCode || null;
}

function errorNames(error) {
  return [error?.name, error?.cause?.name, error?.cause?.cause?.name]
    .filter(value => typeof value === 'string');
}

export function isSecurityStop(error) {
  return providerErrorCode(error) === 'AUTH_STOP'
    || errorNames(error).some(name => SECURITY_ERRORS.has(name))
    || /checkpoint|challenge_required|two.factor|bad.password|account.suspended|feedback.required|sentry.block/i
      .test(String(error?.message || ''));
}

export function isRateLimited(error) {
  const message = [
    error?.message,
    error?.cause?.message,
    error?.cause?.cause?.message
  ].filter(Boolean).join(' ');
  const status = Number(
    error?.statusCode ?? error?.status ??
    error?.cause?.statusCode ?? error?.cause?.status ??
    error?.cause?.response?.status ?? 0
  );
  return providerErrorCode(error) === 'RATE_LIMIT'
    || status === 429
    || errorNames(error).some(name => RATE_LIMIT_ERRORS.has(name))
    || /(?:http|status(?:\s+code)?)\s*[:=]?\s*429\b|rate.limit|too many requests|please wait a few minutes/i.test(message);
}

function isSessionMiss(error) {
  return ['SESSION_MISSING', 'SESSION_INVALID'].includes(providerErrorCode(error))
    || errorNames(error).includes('LoginRequiredError')
    || /sessionunavailableerror|loginrequirederror/i.test(String(error?.message || ''));
}

function isProviderUnavailable(error) {
  return ['PROVIDER_UNAVAILABLE', 'SESSION_STORE_UNREADABLE'].includes(providerErrorCode(error))
    || /cannot find package ['"]?igflare|could not start python bridge|python.*not found|no module named ['"]?instagrapi/i
      .test(String(error?.message || ''));
}

function isTransient(error) {
  const code = providerErrorCode(error);
  const transientCodes = new Set([
    'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNREFUSED',
    'ERR_SOCKET_CLOSED', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'
  ]);
  return transientCodes.has(code)
    || errorNames(error).some(name => ['TimeoutError', 'ConnectError', 'ReadTimeout', 'RequestError'].includes(name))
    || Number(error?.statusCode || error?.cause?.statusCode || 0) >= 500
    || /network.*(timeout|unreachable|reset)|connection.*(timeout|reset|refused)|temporary failure in name resolution/i
      .test(String(error?.message || ''));
}

export function createInstagramAuthOrchestrator({
  igflare,
  instagrapi,
  stateFile = STATE_FILE,
  now = () => Date.now(),
  random = Math.random
}) {
  let statePromise;
  let saveQueue = Promise.resolve();

  async function loadState() {
    if (!statePromise) {
      statePromise = (async () => {
        try {
          const parsed = JSON.parse(await readFile(stateFile, 'utf8'));
          const fresh = initialState();
          if (parsed?.schemaVersion !== 1) return fresh;
          const lastSuccessfulProvider = PROVIDER_ORDER.includes(parsed.lastSuccessfulProvider)
            ? parsed.lastSuccessfulProvider : null;
          return {
            ...fresh,
            ...parsed,
            lastSuccessfulProvider,
            rateLimitedUntil: Number(parsed.rateLimitedUntil || 0),
            blocked: parsed.blocked && typeof parsed.blocked === 'object' ? parsed.blocked : null,
            publishBlocked: parsed.publishBlocked && typeof parsed.publishBlocked === 'object'
              ? parsed.publishBlocked : null,
            providers: Object.fromEntries(PROVIDER_ORDER.map(name => [
              name, { ...fresh.providers[name], ...(parsed.providers?.[name] || {}) }
            ]))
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
    const task = saveQueue.then(async () => {
      await mkdir(path.dirname(stateFile), { recursive: true, mode: 0o700 });
      await chmod(path.dirname(stateFile), 0o700).catch(() => {});
      const temporary = stateFile + '.' + process.pid + '.' + now() + '.tmp';
      try {
        await writeFile(temporary, JSON.stringify(state, null, 2), {
          encoding: 'utf8', mode: 0o600, flag: 'wx'
        });
        await rename(temporary, stateFile);
        await chmod(stateFile, 0o600).catch(() => {});
      } finally {
        await unlink(temporary).catch(() => {});
      }
    });
    saveQueue = task.catch(() => {});
    return task;
  }

  function orderedProviders(state) {
    if (!PROVIDER_ORDER.includes(state.lastSuccessfulProvider)) return [...PROVIDER_ORDER];
    return [state.lastSuccessfulProvider, ...PROVIDER_ORDER.filter(name => name !== state.lastSuccessfulProvider)];
  }

  async function recordSuccess(provider, result) {
    const state = await loadState();
    const record = state.providers[provider];
    record.failures = 0;
    record.cooldownUntil = 0;
    record.lastSuccessAt = new Date(now()).toISOString();
    record.lastErrorCode = null;
    state.lastSuccessfulProvider = provider;
    state.rateLimitedUntil = 0;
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
        provider, code: record.lastErrorCode,
        at: new Date(now()).toISOString(), requiresManualReview: true
      };
    }
    if (isRateLimited(error)) {
      state.rateLimitedUntil = Math.max(state.rateLimitedUntil, now() + RATE_LIMIT_COOLDOWN_MS);
    }
    await saveState(state);
  }

  async function recordUncertainPublish(provider, error) {
    const state = await loadState();
    const record = state.providers[provider];
    record.lastFailureAt = new Date(now()).toISOString();
    record.lastErrorCode = providerErrorCode(error) || 'PUBLISH_UNCERTAIN';
    state.publishBlocked = {
      provider, code: 'PUBLISH_UNCERTAIN',
      at: new Date(now()).toISOString(), requiresManualReview: true
    };
    await saveState(state);
  }

  async function ensureNotBlocked() {
    const state = await loadState();
    if (state.blocked?.requiresManualReview) {
      throw new Error(
        'Autentikasi Instagram dikunci setelah ' + state.blocked.code +
        ' pada provider ' + state.blocked.provider +
        '. Periksa dan selesaikan status akun melalui aplikasi Instagram resmi sebelum reset manual.'
      );
    }
    if (state.rateLimitedUntil > now()) {
      const seconds = Math.ceil((state.rateLimitedUntil - now()) / 1000);
      throw new Error('Instagram sedang membatasi permintaan. Semua provider dijeda selama ' + seconds + ' detik; jangan berpindah provider untuk menghindari batas ini.');
    }
  }

  async function providerCoolingDown(provider) {
    const state = await loadState();
    return Number(state.providers[provider].cooldownUntil || 0) > now();
  }

  async function getStatus() {
    await ensureNotBlocked();
    const state = await loadState();
    let lastError = null;
    for (const provider of orderedProviders(state)) {
      if (await providerCoolingDown(provider)) continue;
      const adapter = provider === 'igflare' ? igflare : instagrapi;
      try {
        const result = await adapter.status();
        return await recordSuccess(provider, result);
      } catch (error) {
        lastError = error;
        if (isSecurityStop(error) || isRateLimited(error)) {
          await recordFailure(provider, error);
          throw error;
        }
        if (isSessionMiss(error)) continue;
        if (isProviderUnavailable(error) || isTransient(error)) {
          await recordFailure(provider, error);
          continue;
        }
        throw error;
      }
    }
    if (lastError) throw lastError;
    throw new Error('Tidak ada sesi Instagram yang dapat divalidasi: seluruh provider masih dalam cooldown atau belum memiliki sesi.');
  }

  async function login() {
    await ensureNotBlocked();
    const state = await loadState();
    let lastError = null;
    for (const provider of orderedProviders(state)) {
      if (await providerCoolingDown(provider)) continue;
      const adapter = provider === 'igflare' ? igflare : instagrapi;
      try {
        if (provider === 'igflare' && !(await adapter.available())) continue;
        const result = await adapter.login();
        return await recordSuccess(provider, result);
      } catch (error) {
        lastError = error;
        await recordFailure(provider, error);
        if (isSecurityStop(error) || isRateLimited(error)) throw error;
        if (isProviderUnavailable(error)) continue;
        // A login request may already have reached Instagram. Do not start another
        // credential flow in the same run after a transport or unknown failure.
        throw error;
      }
    }
    if (lastError) throw lastError;
    throw new Error('Tidak ada provider autentikasi yang siap. Periksa konfigurasi dan cooldown dengan .igproviders.');
  }

  async function publish(type, input) {
    await ensureNotBlocked();
    const state = await loadState();
    if (state.publishBlocked?.requiresManualReview) {
      throw new Error(
        'Publikasi Instagram dikunci karena hasil upload sebelumnya belum pasti. Periksa profil Instagram secara manual, lalu gunakan .igpublishresolve CONFIRMED.'
      );
    }
    const profile = await getStatus();
    const adapter = profile.provider === 'igflare' ? igflare : instagrapi;
    try {
      const result = type === 'reel'
        ? await adapter.publishReel(input)
        : await adapter.publishImage(input);
      return { ...result, provider: profile.provider };
    } catch (error) {
      if (providerErrorCode(error) === 'PUBLISH_UNCERTAIN') {
        await recordUncertainPublish(profile.provider, error);
      }
      throw error;
    }
  }

  async function resetAuthBlock(confirmation) {
    if (confirmation !== 'CONFIRMED') {
      throw new Error('Konfirmasi wajib: .igauthreset CONFIRMED setelah pemeriksaan akun melalui aplikasi Instagram resmi.');
    }
    const state = await loadState();
    state.blocked = null;
    state.rateLimitedUntil = 0;
    await saveState(state);
    return true;
  }

  async function resolvePublishUncertain(confirmation) {
    if (confirmation !== 'CONFIRMED') {
      throw new Error('Konfirmasi wajib: .igpublishresolve CONFIRMED setelah memeriksa profil dan status postingan di Instagram.');
    }
    const state = await loadState();
    state.publishBlocked = null;
    await saveState(state);
    return true;
  }

  async function getStatusSnapshot() {
    const state = await loadState();
    const nowValue = now();
    const providers = {};
    for (const name of PROVIDER_ORDER) {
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
      rateLimitCooldownSeconds: Math.max(0, Math.ceil((state.rateLimitedUntil - nowValue) / 1000)),
      publishBlocked: state.publishBlocked,
      providers
    };
  }

  return {
    getStatus, login, publish, getStatusSnapshot, resetAuthBlock, resolvePublishUncertain
  };
}
