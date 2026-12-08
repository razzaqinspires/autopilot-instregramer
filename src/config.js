import 'dotenv/config';

const split = (value, fallback) => (value || fallback).split(',').map(x => x.trim()).filter(Boolean);

export const config = Object.freeze({
  botName: process.env.BOT_NAME || 'Autopilot',
  ownerNumber: (process.env.OWNER_NUMBER || '').replace(/\D/g, ''),
  pairingNumber: (process.env.PAIRING_NUMBER || process.env.OWNER_NUMBER || '').replace(/\D/g, ''),
  sessionDir: process.env.SESSION_DIR || './session',
  prefixes: split(process.env.PREFIXES, '.,!,#,/'),
  maxMediaBytes: Math.max(1, Number(process.env.MAX_MEDIA_MB || 80)) * 1024 * 1024,
  logLevel: process.env.LOG_LEVEL || 'info',
  instagram: {
    username: process.env.IG_USERNAME || '',
    password: process.env.IG_PASSWORD || '',
    verificationCode: process.env.IG_VERIFICATION_CODE || '',
    sessionFile: process.env.IG_SESSION_FILE || './data/private/instagram-session.json',
    pythonBin: process.env.PYTHON_BIN || 'python3'
  }
});

export function validateConfig() {
  if (!config.ownerNumber) throw new Error('OWNER_NUMBER is required in .env');
  if (!config.pairingNumber) throw new Error('PAIRING_NUMBER is required in .env');
  if (!config.prefixes.length) throw new Error('At least one PREFIXES value is required');
}
