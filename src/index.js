import { validateConfig, config } from './config.js';
import { logger } from './lib/logger.js';
import { startWhatsApp } from './whatsapp.js';
import { initializeRuntimeConfig } from './lib/runtime-config.js';

try {
  validateConfig();
  const runtimeConfig = await initializeRuntimeConfig();
  logger.info({
    bot: config.botName,
    prefixes: config.prefixes,
    whatsappAuthMode: config.whatsappAuthMode,
    ownerNumberConfigured: Boolean(config.ownerNumber),
    selfAccessEnabled: runtimeConfig.selfAccessEnabled,
    pairingNumberLastFour: config.pairingNumber.slice(-4)
  }, 'Starting Autopilot Instregramer');

  await startWhatsApp();
} catch (error) {
  logger.fatal({ err: error }, 'Autopilot startup failed');
  process.exitCode = 1;
}
