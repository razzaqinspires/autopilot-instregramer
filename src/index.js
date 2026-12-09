import { validateConfig, config } from './config.js';
import { logger } from './lib/logger.js';
import { startWhatsApp } from './whatsapp.js';
import { initializeRuntimeConfig } from './lib/runtime-config.js';
import { startScheduler, stopScheduler } from './lib/scheduler.js';
import { startAutopilot, stopAutopilot } from './lib/autopilot.js';

try {
  validateConfig();
  const runtimeConfig = await initializeRuntimeConfig();
  await startScheduler();
  await startAutopilot();
  logger.info({
    bot: config.botName,
    prefixes: config.prefixes,
    whatsappAuthMode: config.whatsappAuthMode,
    ownerNumberConfigured: Boolean(config.ownerNumber),
    ownerNumberLastFour: config.ownerNumber.slice(-4),
    selfAccessEnabled: runtimeConfig.selfAccessEnabled,
    pairingNumberLastFour: config.pairingNumber.slice(-4)
  }, 'Starting Autopilot Instregramer');

  const shutdown = async signal => {
    logger.info({ signal }, 'Shutting down Autopilot');
    await stopAutopilot();
    await stopScheduler();
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  await startWhatsApp();
} catch (error) {
  logger.fatal({ err: error }, 'Autopilot startup failed');
  process.exitCode = 1;
}
