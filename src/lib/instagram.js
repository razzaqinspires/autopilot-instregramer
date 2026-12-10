import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

const bridgePath = path.resolve('python/instagram_bridge.py');

function resolvePythonBinary() {
  const configured = String(config.instagram.pythonBin || '').trim();
  const virtualEnvironmentPython = path.resolve('.venv/bin/python');
  const usesDefaultInterpreter = !configured || ['python', 'python3'].includes(configured);

  // Prefer the project's isolated environment when PYTHON_BIN is unset or
  // still has the common python3 default. Explicit custom interpreters win.
  if (usesDefaultInterpreter && existsSync(virtualEnvironmentPython)) {
    return virtualEnvironmentPython;
  }
  return configured || 'python3';
}

function runBridge(request) {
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
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk.slice(0, 4000); });
    child.on('error', error => reject(new Error(`Could not start Python bridge: ${error.message}. Install Python and requirements.txt.`)));
    child.on('close', code => {
      let result;
      try {
        result = JSON.parse(stdout.trim().split('\n').at(-1));
      } catch {
        reject(new Error(`Python bridge returned an invalid response (exit ${code}). ${stderr.slice(-500)}`));
        return;
      }
      if (code !== 0 || !result.ok) {
        const detail = [
          `Instagram ${result.error_type || 'error'}: ${result.error || stderr.slice(-500) || `exit code ${code}`}`,
          result.instagrapi_version ? `instagrapi=${result.instagrapi_version}` : '',
          result.recovery_hint || ''
        ].filter(Boolean).join('\n');
        reject(new Error(detail));
        return;
      }
      resolve(result);
    });
    child.stdin.end(JSON.stringify(request));
  });
}

export function instagramConfigured() {
  return Boolean(config.instagram.username && config.instagram.password);
}

export async function getInstagramStatus() {
  if (!instagramConfigured()) throw new Error('Set IG_USERNAME and IG_PASSWORD in .env.');
  return runBridge({ action: 'status' });
}

export async function getInstagramProfile() {
  if (!instagramConfigured()) throw new Error('Set IG_USERNAME and IG_PASSWORD in .env.');
  return runBridge({ action: 'profile' });
}

export async function publishImage({ filePath, caption }) {
  if (!instagramConfigured()) throw new Error('Set IG_USERNAME and IG_PASSWORD in .env.');
  return runBridge({ action: 'publish_image', media_path: filePath, caption });
}

export async function publishReel({ filePath, caption }) {
  if (!instagramConfigured()) throw new Error('Set IG_USERNAME and IG_PASSWORD in .env.');
  return runBridge({ action: 'publish_reel', media_path: filePath, caption });
}
