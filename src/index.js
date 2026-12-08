import { validateConfig, config } from './config.js';
import { logger } from './lib/logger.js';
import { startWhatsApp } from './whatsapp.js';

validateConfig();
logger.info({ bot: config.botName, prefixes: config.prefixes }, 'Starting Autopilot Instregramer');
await startWhatsApp();
