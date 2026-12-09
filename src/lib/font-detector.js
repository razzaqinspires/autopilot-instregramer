import { access, mkdir, readdir, writeFile, chmod } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';

const PROFILE_DIR = path.resolve('./data/autopilot');
const PROFILE_FILE = path.join(PROFILE_DIR, 'font-profile.json');
const CANDIDATES = [
  '/system/fonts/Roboto-Regular.ttf',
  '/system/fonts/Roboto-Medium.ttf',
  '/system/fonts/NotoSans-Regular.ttf',
  '/system/fonts/DroidSans.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf',
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf'
];

async function exists(file) {
  try { await access(file); return true; } catch { return false; }
}

function run(command, args) {
  return new Promise(resolve => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { output += chunk; });
    child.once('error', () => resolve(''));
    child.once('close', () => resolve(output.trim()));
  });
}

async function scanFontDirectories() {
  const roots = ['/system/fonts', '/usr/share/fonts', '/usr/local/share/fonts', path.resolve('./assets/fonts')];
  const found = [];
  for (const root of roots) {
    try {
      const entries = await readdir(root, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && /(?:roboto|noto.?sans|dejavu.?sans|liberation.?sans).*\.(?:ttf|otf)$/i.test(entry.name)) {
          found.push(path.join(root, entry.name));
        }
      }
    } catch {}
  }
  return found;
}

export async function detectAndWriteFontProfile(preferred = '') {
  const candidates = [...new Set([preferred, ...CANDIDATES, ...(await scanFontDirectories())].filter(Boolean))];
  let fontFile = '';
  for (const candidate of candidates) {
    if (await exists(candidate)) { fontFile = candidate; break; }
  }
  if (!fontFile) {
    const match = await run('fc-match', ['-f', '%{file}', 'sans']);
    if (match && await exists(match)) fontFile = match;
  }
  const profile = {
    schemaVersion: 1,
    detected: Boolean(fontFile),
    family: fontFile ? path.basename(fontFile).replace(/[-_](Regular|Medium|Bold).*$/i, '') : 'Sans',
    fontFile: fontFile || null,
    detectedAt: new Date().toISOString(),
    source: fontFile ? 'local-font-scan' : 'ffmpeg-fontconfig-fallback'
  };
  await mkdir(PROFILE_DIR, { recursive: true, mode: 0o700 });
  await writeFile(PROFILE_FILE, JSON.stringify(profile, null, 2) + '\n', { mode: 0o600 });
  await chmod(PROFILE_FILE, 0o600).catch(() => {});
  return profile;
}
