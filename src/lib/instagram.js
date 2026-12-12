import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import {
  igFlareAvailable, validateIgFlareSession, loginIgFlare,
  publishIgFlareImage, publishIgFlareReel
} from './instagram-provider-igflare.js';
import { createInstagramAuthOrchestrator } from './instagram-auth-orchestrator.js';

const bridgePath = path.resolve('python/instagram_bridge.py');
const BRIDGE_TIMEOUT_MS = 120_000;
const PROFILE_CACHE_TTL_MS = 20_000;
const LOGIN_COOLDOWN_MS = 120_000;
const MAX_STDOUT_BYTES = 1024 * 1024;
const MAX_STDERR_BYTES = 12_000;

let bridgeQueue = Promise.resolve();
let profileCache = null;
let profileCacheUntil = 0;
let profileRequest = null;
let loginRequest = null;
let lastLoginStartedAt = 0;

function resolvePythonBinary() {
  const configured = String(config.instagram.pythonBin || '').trim();
  const virtualEnvironmentPython = path.resolve('.venv/bin/python');
  const usesDefaultInterpreter = !configured || ['python', 'python3'].includes(configured);

  if (usesDefaultInterpreter && existsSync(virtualEnvironmentPython)) {
    return virtualEnvironmentPython;
  }
  return configured || 'python3';
}

function runBridgeProcess(request) {
  return new Promise((resolve, reject) => {
    const child = spawn(resolvePythonBinary(), [bridgePath], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        IG_USERNAME: config.instagram.username,
        IG_PASSWORD: config.instagram.password,
        IG_VERIFICATION_CODE: config.instagram.verificationCode,
        IG_SESSION_FILE: path.resolve(config.instagram.sessionFile)
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      shell: false
    });

    let stdout = '';
    let stderr = '';
    let outputOverflow = false;
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      outputOverflow = true;
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 2500).unref?.();
    }, BRIDGE_TIMEOUT_MS);
    timeout.unref?.();

    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(result);
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (Buffer.byteLength(stdout) + Buffer.byteLength(chunk) > MAX_STDOUT_BYTES) {
        outputOverflow = true;
        child.kill('SIGTERM');
        return;
      }
      stdout += chunk;
    });
    child.stderr.on('data', chunk => {
      if (stderr.length < MAX_STDERR_BYTES) {
        stderr += chunk.slice(0, MAX_STDERR_BYTES - stderr.length);
      }
    });
    child.on('error', error => {
      finish(new Error(
        `Could not start Python bridge: ${error.message}. Verify PYTHON_BIN and run npm run check:python-deps.`
      ));
    });
    child.on('close', code => {
      if (outputOverflow) {
        finish(new Error('Instagram bridge exceeded its output or time limit; the request was terminated.'));
        return;
      }
      let result;
      try {
        const responseLine = stdout.trim().split('\n').at(-1);
        result = JSON.parse(responseLine);
      } catch {
        finish(new Error(`Python bridge returned an invalid response (exit ${code}). ${stderr.slice(-500)}`));
        return;
      }

      if (code !== 0 || !result.ok) {
        const diagnostic = result.diagnostics
          ? '\nDiagnostik aman: ' + JSON.stringify(result.diagnostics)
          : '';
        const detail = [
          `Instagram ${result.error_type || 'error'}: ${result.error || stderr.slice(-500) || `exit code ${code}`}`,
          result.instagrapi_version ? `instagrapi=${result.instagrapi_version}` : '',
          result.recovery_hint || '',
          diagnostic
        ].filter(Boolean).join('\n');
        finish(new Error(detail));
        return;
      }
      finish(null, result);
    });

    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE') finish(new Error('Could not send request to Python bridge: ' + error.message));
    });
    child.stdin.end(JSON.stringify(request));
  });
}

function runBridge(request) {
  const task = bridgeQueue.then(() => runBridgeProcess(request));
  // A failed job must not poison subsequent jobs in the serial queue.
  bridgeQueue = task.catch(() => {});
  return task;
}

const authOrchestrator = createInstagramAuthOrchestrator({
  igflare: {
    available: igFlareAvailable,
    status: validateIgFlareSession,
    login: loginIgFlare,
    publishImage: publishIgFlareImage,
    publishReel: publishIgFlareReel
  },
  instagrapi: {
    status: () => runBridge({ action: 'status' }),
    login: () => runBridge({ action: 'login' }),
    publishImage: input => runBridge({ action: 'publish_image', media_path: input.filePath, caption: input.caption }),
    publishReel: input => runBridge({ action: 'publish_reel', media_path: input.filePath, caption: input.caption })
  }
});

async function readAccountSnapshot({ force = false } = {}) {
  if (!instagramConfigured()) throw new Error('Set IG_SESSION_FILE to a valid saved session, or configure IG_USERNAME and IG_PASSWORD in .env.');
  if (!force && profileCache && Date.now() < profileCacheUntil) return profileCache;
  if (profileRequest) return profileRequest;
  profileRequest = authOrchestrator.getStatus()
    .then(result => {
      profileCache = result;
      profileCacheUntil = Date.now() + PROFILE_CACHE_TTL_MS;
      return result;
    })
    .finally(() => { profileRequest = null; });
  return profileRequest;
}

export function instagramCredentialsConfigured() {
  return Boolean(config.instagram.username && config.instagram.password);
}

export function instagramConfigured() {
  return instagramCredentialsConfigured() || existsSync(path.resolve(config.instagram.sessionFile));
}

export async function getInstagramStatus(options = {}) {
  return readAccountSnapshot(options);
}

export async function getInstagramProfile(options = {}) {
  return readAccountSnapshot(options);
}

export async function loginInstagram() {
  if (!instagramCredentialsConfigured()) throw new Error('Password login is unavailable: configure IG_USERNAME and IG_PASSWORD, or authenticate once through Nexora CLI and use the shared session.');
  if (loginRequest) return loginRequest;
  const now = Date.now();
  const elapsed = now - lastLoginStartedAt;
  if (lastLoginStartedAt && elapsed < LOGIN_COOLDOWN_MS) {
    const remaining = Math.ceil((LOGIN_COOLDOWN_MS - elapsed) / 1000);
    throw new Error('Autentikasi Instagram baru dicoba. Cooldown lokal tersisa ' + remaining + ' detik.');
  }
  lastLoginStartedAt = now;
  loginRequest = authOrchestrator.login()
    .then(result => {
      profileCache = result;
      profileCacheUntil = Date.now() + PROFILE_CACHE_TTL_MS;
      return result;
    })
    .finally(() => { loginRequest = null; });
  return loginRequest;
}

export async function getInstagramProviderStatus() {
  return authOrchestrator.getStatusSnapshot();
}

export async function resetInstagramAuthBlock(confirmation) {
  profileCache = null;
  profileCacheUntil = 0;
  return authOrchestrator.resetAuthBlock(confirmation);
}

export async function resolveInstagramPublishUncertain(confirmation) {
  return authOrchestrator.resolvePublishUncertain(confirmation);
}

export async function publishImage({ filePath, caption }) {
  if (!instagramConfigured()) throw new Error('Set IG_USERNAME and IG_PASSWORD in .env.');
  return authOrchestrator.publish('image', { filePath, caption });
}

export async function publishReel({ filePath, caption }) {
  if (!instagramConfigured()) throw new Error('Set IG_USERNAME and IG_PASSWORD in .env.');
  return authOrchestrator.publish('reel', { filePath, caption });
}
