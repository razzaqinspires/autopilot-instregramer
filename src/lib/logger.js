import pino from 'pino';
import { Writable } from 'node:stream';
import { config } from '../config.js';

const colors = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m',
  gray: '\x1b[90m'
};

const levelStyle = {
  10: ['TRACE', colors.gray],
  20: ['DEBUG', colors.gray],
  30: ['INFO ', colors.green],
  40: ['WARN ', colors.yellow],
  50: ['ERROR', colors.red],
  60: ['FATAL', colors.magenta]
};

const cleanValue = value => {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return String(value); }
};

const prettyDestination = new Writable({
  write(chunk, _encoding, callback) {
    try {
      const record = JSON.parse(chunk.toString());
      const [label, color] = levelStyle[record.level] || ['LOG  ', colors.cyan];
      const timestamp = new Date(record.time || Date.now()).toLocaleTimeString('id-ID', { hour12: false });
      const message = record.msg || '';
      const details = Object.entries(record)
        .filter(([key, value]) => !['level', 'time', 'pid', 'hostname', 'msg'].includes(key) && value !== undefined)
        .map(([key, value]) => `${colors.dim}${key}=${cleanValue(value)}${colors.reset}`)
        .join(' ');
      const line = `${colors.dim}${timestamp}${colors.reset} ${color}[${label}]${colors.reset} ${message}${details ? ' ' + details : ''}\n`;
      process.stdout.write(line);
    } catch {
      process.stdout.write(chunk);
    }
    callback();
  }
});

export const logger = pino({
  level: config.logLevel,
  base: { app: config.botName },
  timestamp: pino.stdTimeFunctions.epochTime,
  serializers: {
    err: pino.stdSerializers.err
  }
}, prettyDestination);

// Baileys can be extremely verbose. Keep its internal protocol logs silent;
// application events and command logs continue through the logger above.
export const baileysLogger = pino({ level: 'silent' });
