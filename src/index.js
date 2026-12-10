import { validateConfig, config } from './config.js';
import { logger } from './lib/logger.js';
import { startWhatsApp } from './whatsapp.js';
import { initializeRuntimeConfig } from './lib/runtime-config.js';
import { startScheduler, stopScheduler } from './lib/scheduler.js';
import { startAutopilot, stopAutopilot } from './lib/autopilot.js';

const expectedSupervisorPid = Number(process.env.AUTOPILOT_SUPERVISOR_PID || 0);
if (process.env.AUTOPILOT_SUPERVISED !== '1' ||
    !Number.isSafeInteger(expectedSupervisorPid) ||
    expectedSupervisorPid <= 1 ||
    process.ppid !== expectedSupervisorPid) {
  throw new Error('Start Autopilot with npm start. The bot worker must be managed by the singleton supervisor.');
}

function terminateOrphanWorkerGroup() {
  try {
    if (process.platform !== 'win32') process.kill(-process.pid, 'SIGTERM');
    else process.kill(process.pid, 'SIGTERM');
  } catch {
    process.kill(process.pid, 'SIGTERM');
  }
}

const supervisorGuard = setInterval(() => {
  if (process.ppid !== expectedSupervisorPid) {
    logger.fatal({ expectedSupervisorPid, actualParentPid: process.ppid }, 'Supervisor parent disappeared; stopping orphan worker group');
    terminateOrphanWorkerGroup();
    return;
  }
  try {
    process.kill(expectedSupervisorPid, 0);
  } catch (error) {
    if (error.code === 'ESRCH') terminateOrphanWorkerGroup();
  }
}, 1500);
supervisorGuard.unref();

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

  let shutdownPromise = null;
  const shutdown = signal => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      logger.info({ signal }, 'Shutting down Autopilot');
      clearInterval(supervisorGuard);
      await stopAutopilot();
      await stopScheduler();
      process.exit(0);
    })();
    return shutdownPromise;
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  await startWhatsApp();
} catch (error) {
  logger.fatal({ err: error }, 'Autopilot startup failed');
  process.exitCode = 1;
}
