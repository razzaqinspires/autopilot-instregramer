import 'dotenv/config';

const split = (value, fallback) => (value || fallback).split(',').map(x => x.trim()).filter(Boolean);

export const config = Object.freeze({
  botName: process.env.BOT_NAME || 'Autopilot',
  ownerNumber: (process.env.OWNER_NUMBER || '').replace(/\D/g, ''),
  pairingNumber: (process.env.PAIRING_NUMBER || process.env.OWNER_NUMBER || '').replace(/\D/g, ''),
  whatsappAuthMode: (process.env.WHATSAPP_AUTH_MODE || 'pairing').trim().toLowerCase(),
  sessionDir: process.env.SESSION_DIR || './session',
  prefixes: split(process.env.PREFIXES, '.,!,#,/'),
  maxMediaBytes: Math.max(1, Number(process.env.MAX_MEDIA_MB || 80)) * 1024 * 1024,
  logLevel: process.env.LOG_LEVEL || 'info',
  instagram: {
    username: process.env.IG_USERNAME || '',
    password: process.env.IG_PASSWORD || '',
    verificationCode: process.env.IG_VERIFICATION_CODE || '',
    sessionFile: process.env.IG_SESSION_FILE || './data/private/instagram-session.json',
    igflareSessionFile: process.env.IGFLARE_SESSION_FILE || './data/private/igflare-session.enc',
    sessionEncryptionKey: process.env.IG_SESSION_ENCRYPTION_KEY || '',
    pythonBin: process.env.PYTHON_BIN || 'python3',
    reelApiUrl: process.env.IG_REEL_API_URL || ''
  }
});

export function validateConfig() {
  if (!/^\d{8,15}$/.test(config.ownerNumber)) {
    throw new Error('OWNER_NUMBER must be a real phone number in international format (digits only, 8–15 digits). Edit .env; do not leave the example placeholder.');
  }

  if (!/^\d{8,15}$/.test(config.pairingNumber)) {
    throw new Error('PAIRING_NUMBER must be a real WhatsApp phone number in international format (digits only, 8–15 digits).');
  }

  if (!['pairing', 'qr'].includes(config.whatsappAuthMode)) {
    throw new Error('WHATSAPP_AUTH_MODE must be either "pairing" or "qr".');
  }

  if (!config.prefixes.length) {
    throw new Error('At least one PREFIXES value is required');
  }
}
