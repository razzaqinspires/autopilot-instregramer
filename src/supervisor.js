import { mkdir, readFile, rm, stat, writeFile, readlink } from 'node:fs/promises';
import { spawn, execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { watch } from 'chokidar';
import { isWatchableSourcePath, requiresDependencyRefresh } from './lib/supervisor-policy.js';

const execFile = promisify(execFileCallback);

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_ENTRY = path.join(APP_ROOT, 'src', 'index.js');
const SUPERVISOR_ENTRY = path.join(APP_ROOT, 'src', 'supervisor.js');
const LOCK_DIR = path.join(APP_ROOT, 'data', 'runtime', 'supervisor.lock');
const LOCK_OWNER_FILE = path.join(LOCK_DIR, 'owner.json');
const SUPERVISOR_BOOTSTRAP_FILES = new Set(['src/supervisor.js', 'src/lib/supervisor-policy.js', 'package.json', 'package-lock.json', 'npm-shrinkwrap.json']);
const WATCH_PATHS = [
  'src',
  'plugins',
  'python',
  'scripts',
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'requirements.txt'
];

const RELOAD_DEBOUNCE_MS = 2200;
const WORKER_GRACE_MS = 12_000;
const WORKER_KILL_WAIT_MS = 3_000;
const DEPENDENCY_INSTALL_TIMEOUT_MS = 180_000;
const MAX_RESTART_ATTEMPTS = 8;
const MAX_LOG_DETAIL = 3000;

process.umask(0o077);

let lockToken = null;
let watcher = null;
let worker = null;
let orphanCleanup = null;
let orphanCleanupFailed = false;
let shuttingDown = false;
let shutdownPromise = null;
let restartTimer = null;
let crashTimer = null;
let dependencyInstallRunning = false;
let dependencyInstallController = null;
let dependencyInstallPromise = null;
let crashAttempts = 0;
let restartChain = Promise.resolve();
const pendingChanges = new Map();

function log(level, message, details = {}) {
  const timestamp = new Date().toISOString();
  const suffix = Object.keys(details).length ? ' ' + JSON.stringify(details) : '';
  const line = timestamp + ' [' + level.toUpperCase() + '] ' + message + suffix + '\n';
  (level === 'error' || level === 'fatal' ? process.stderr : process.stdout).write(line);
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function processExists(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

function signalWorkerTree(child, signal) {
  if (process.platform !== 'win32' && Number.isSafeInteger(child.pid)) {
    try {
      process.kill(-child.pid, signal);
      return true;
    } catch (error) {
      if (error.code === 'ESRCH') return false;
      throw error;
    }
  }
  try {
    return child.kill(signal);
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

async function waitForWorkerTreeExit(child, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const workerExited = child.exitCode !== null || child.signalCode !== null;
    let groupExists = false;
    if (process.platform !== 'win32' && Number.isSafeInteger(child.pid)) {
      try {
        process.kill(-child.pid, 0);
        groupExists = true;
      } catch (error) {
        groupExists = error.code !== 'ESRCH';
      }
    }
    if (workerExited && !groupExists) return true;
    await delay(100);
  }
  return process.platform === 'win32' &&
    (child.exitCode !== null || child.signalCode !== null);
}

async function terminateOrphanedWorkerTree(child) {
  if (process.platform === 'win32' || !Number.isSafeInteger(child.pid)) return true;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch (error) {
    if (error.code === 'ESRCH') return true;
    throw error;
  }
  if (await waitForWorkerTreeExit(child, 1500)) return true;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
  return waitForWorkerTreeExit(child, WORKER_KILL_WAIT_MS);
}

async function inspectExistingLock() {
  let owner;
  try {
    owner = JSON.parse(await readFile(LOCK_OWNER_FILE, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    const details = await stat(LOCK_DIR).catch(() => null);
    if (!details) return 'stale';
    return Date.now() - details.mtimeMs > 5000 ? 'stale' : 'initializing';
  }

  if (!owner || owner.appRoot !== APP_ROOT || !Number.isSafeInteger(owner.pid)) {
    return 'foreign';
  }
  if (!(await processExists(owner.pid))) return 'stale';

  let processCwd = '';
  let commandLine = '';
  try {
    [processCwd, commandLine] = await Promise.all([
      readlink('/proc/' + owner.pid + '/cwd'),
      readFile('/proc/' + owner.pid + '/cmdline', 'utf8')
    ]);
  } catch {
    return 'unverifiable';
  }

  if (path.resolve(processCwd) === APP_ROOT &&
      commandLine.includes('supervisor.js') &&
      commandLine.includes(APP_ROOT)) {
    return 'active';
  }
  return 'foreign';
}

async function acquireSupervisorLock() {
  await mkdir(path.dirname(LOCK_DIR), { recursive: true, mode: 0o700 });
  lockToken = randomUUID();

  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      await mkdir(LOCK_DIR, { mode: 0o700 });
      try {
        const owner = {
          pid: process.pid,
          appRoot: APP_ROOT,
          supervisorEntry: SUPERVISOR_ENTRY,
          token: lockToken,
          startedAt: new Date().toISOString(),
          node: process.version
        };
        await writeFile(LOCK_OWNER_FILE, JSON.stringify(owner, null, 2) + '\n', {
          encoding: 'utf8',
          mode: 0o600,
          flag: 'wx'
        });
        log('info', 'Supervisor lock acquired', { pid: process.pid });
        return;
      } catch (error) {
        await rm(LOCK_DIR, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const state = await inspectExistingLock();
      if (state === 'active') {
        throw new Error('Autopilot supervisor already runs for this project. Refusing to start a second bot process.');
      }
      if (state === 'foreign' || state === 'unverifiable') {
        throw new Error('Supervisor lock exists but its owner cannot be safely verified. Inspect ' + LOCK_OWNER_FILE + ' before removing it.');
      }
      if (state === 'initializing') {
        await delay(250);
        continue;
      }
      if (state === 'stale') {
        throw new Error(
          'A stale supervisor lock was found. Automatic deletion is disabled to avoid a lock race. ' +
          'Verify no supervisor process is running, then remove ' + LOCK_DIR + ' manually.'
        );
      }
      throw new Error('Supervisor lock is already held or cannot be verified safely. Refusing a second process.');
    }
  }
  throw new Error('Could not acquire supervisor lock after stale-lock recovery attempts.');
}

async function releaseSupervisorLock() {
  if (!lockToken) return;
  try {
    const owner = JSON.parse(await readFile(LOCK_OWNER_FILE, 'utf8'));
    if (owner.token === lockToken && owner.pid === process.pid) {
      await rm(LOCK_DIR, { recursive: true, force: true });
      log('info', 'Supervisor lock released');
    } else {
      log('warn', 'Supervisor lock ownership changed; leaving lock untouched');
    }
  } catch (error) {
    if (error.code !== 'ENOENT') log('error', 'Could not release supervisor lock', { message: error.message });
  } finally {
    lockToken = null;
  }
}

function createWorkerEnvironment() {
  return {
    ...process.env,
    AUTOPILOT_SUPERVISED: '1',
    AUTOPILOT_SUPERVISOR_PID: String(process.pid)
  };
}

function onWorkerEnded(child, outcome) {
  if (worker !== child) return;
  if (child.autopilotStabilityTimer) clearTimeout(child.autopilotStabilityTimer);
  worker = null;

  if (child.autopilotIntentionalStop || shuttingDown) {
    log('info', 'Bot worker stopped', outcome);
    return;
  }

  log('error', 'Bot worker exited unexpectedly', outcome);
  const cleanup = terminateOrphanedWorkerTree(child);
  orphanCleanup = cleanup;
  void cleanup.then(stopped => {
    if (!stopped) {
      orphanCleanupFailed = true;
      log('fatal', 'Orphaned worker subprocesses could not be stopped; refusing automatic replacement', { pid: child.pid });
      void shutdown(1);
      return;
    }
    scheduleCrashRecovery();
  }).catch(error => {
    orphanCleanupFailed = true;
    log('fatal', 'Could not clean up orphaned worker subprocesses', { pid: child.pid, message: error.message });
    void shutdown(1);
  }).finally(() => {
    if (orphanCleanup === cleanup) orphanCleanup = null;
  });
}

function startWorker() {
  if (shuttingDown) return;
  if (worker) {
    log('warn', 'Worker start skipped because an active worker already exists', { pid: worker.pid });
    return;
  }

  const child = spawn(process.execPath, [WORKER_ENTRY], {
    cwd: APP_ROOT,
    env: createWorkerEnvironment(),
    stdio: 'inherit',
    windowsHide: true,
    detached: process.platform !== 'win32',
    shell: false
  });
  worker = child;
  child.autopilotIntentionalStop = false;
  child.once('spawn', () => {
    child.autopilotStabilityTimer = setTimeout(() => {
      if (worker === child) crashAttempts = 0;
    }, 30_000);
    child.autopilotStabilityTimer.unref();
    log('info', 'Bot worker started', { pid: child.pid, supervisorPid: process.pid });
  });
  child.once('error', error => {
    log('error', 'Bot worker process error', { message: error.message, pid: child.pid || null });
    // A spawn failure has no PID and no worker to stop. A kill error on an
    // existing PID is not evidence of exit: keep the lease until 'exit'.
    if (child.pid === undefined) {
      onWorkerEnded(child, { reason: 'spawn-error', message: error.message });
    }
  });
  child.once('exit', (code, signal) => {
    onWorkerEnded(child, { code, signal });
  });
}

async function stopWorker(reason) {
  const child = worker;
  if (!child) return;
  child.autopilotIntentionalStop = true;
  log('info', 'Stopping bot worker process group for controlled replacement', { pid: child.pid, reason });

  if (child.exitCode === null && child.signalCode === null) {
    signalWorkerTree(child, 'SIGTERM');
  }
  let stopped = await waitForWorkerTreeExit(child, WORKER_GRACE_MS);
  if (!stopped) {
    log('warn', 'Worker process group did not stop gracefully; sending SIGKILL', { pid: child.pid });
    signalWorkerTree(child, 'SIGKILL');
    stopped = await waitForWorkerTreeExit(child, WORKER_KILL_WAIT_MS);
  }
  if (!stopped) {
    throw new Error('Old worker process group did not exit after SIGKILL; replacement refused to prevent duplicate bot or CLI processes.');
  }

  if (worker === child) worker = null;
}

async function installChangedDependencies(changedPaths) {
  if (!requiresDependencyRefresh(changedPaths)) return true;
  if (dependencyInstallRunning) return false;

  dependencyInstallRunning = true;
  const controller = new AbortController();
  dependencyInstallController = controller;
  log('warn', 'Dependency manifest changed; refreshing packages without lifecycle scripts');
  let installPromise = null;
  try {
    installPromise = execFile('npm', [
      'install',
      '--no-save',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--package-lock=false'
    ], {
      cwd: APP_ROOT,
      env: {
        ...process.env,
        npm_config_ignore_scripts: 'true',
        npm_config_audit: 'false',
        npm_config_fund: 'false'
      },
      timeout: DEPENDENCY_INSTALL_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
      signal: controller.signal
    });
    dependencyInstallPromise = installPromise;
    const { stdout, stderr } = await installPromise;
    const output = [stdout, stderr].filter(Boolean).join('\n').trim();
    log('info', 'Dependency refresh completed', {
      output: output.slice(-MAX_LOG_DETAIL) || '(no output)'
    });
    return true;
  } catch (error) {
    log('error', 'Dependency refresh failed; current worker remains active', {
      message: error.message,
      output: [error.stdout, error.stderr].filter(Boolean).join('\n').slice(-MAX_LOG_DETAIL)
    });
    return false;
  } finally {
    if (dependencyInstallPromise === installPromise) dependencyInstallPromise = null;
    if (dependencyInstallController === controller) dependencyInstallController = null;
    dependencyInstallRunning = false;
  }
}

function scheduleCrashRecovery() {
  if (shuttingDown || crashTimer || restartTimer) return;
  crashAttempts += 1;
  if (crashAttempts > MAX_RESTART_ATTEMPTS) {
    log('fatal', 'Worker restart limit reached; stopping supervisor', { attempts: crashAttempts - 1 });
    void shutdown(1);
    return;
  }

  const waitMs = Math.min(1000 * (2 ** Math.min(crashAttempts - 1, 5)), 30_000);
  log('warn', 'Scheduling worker recovery', { attempt: crashAttempts, waitMs });
  crashTimer = setTimeout(() => {
    crashTimer = null;
    queueWorkerRestart('unexpected worker exit').catch(error => {
      log('fatal', 'Worker recovery failed', { message: error.message });
      void shutdown(1);
    });
  }, waitMs);
}

async function performWorkerRestart(reason, changedPaths) {
  if (shuttingDown) return;
  if (orphanCleanup) await orphanCleanup.catch(() => {});
  if (shuttingDown) return;
  if (crashTimer) {
    clearTimeout(crashTimer);
    crashTimer = null;
  }

  const dependenciesReady = await installChangedDependencies(changedPaths);
  if (shuttingDown) return;
  if (!dependenciesReady) {
    if (!worker) scheduleCrashRecovery();
    return;
  }

  await stopWorker(reason);
  if (!shuttingDown) {
    startWorker();
    log('info', 'Hot reload completed', { reason, changedFiles: changedPaths.size });
    const bootstrapChanges = [...changedPaths].filter(file => SUPERVISOR_BOOTSTRAP_FILES.has(file));
    if (bootstrapChanges.length) {
      log('warn', 'Supervisor bootstrap changed. Worker is refreshed, but restart the supervisor with Ctrl+C then npm start to load controller/dependency changes.', {
        files: bootstrapChanges
      });
    }
  }
}

function queueWorkerRestart(reason, changedPaths = new Set()) {
  restartChain = restartChain.then(() => performWorkerRestart(reason, changedPaths));
  return restartChain;
}

function scheduleSourceReload(event, relativePath) {
  if (shuttingDown || dependencyInstallRunning || !isWatchableSourcePath(relativePath)) return;
  pendingChanges.set(relativePath, event);

  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    const changes = new Map(pendingChanges);
    pendingChanges.clear();
    const paths = new Set(changes.keys());
    const summary = [...changes].map(([file, type]) => type + ':' + file).slice(0, 40);
    log('info', 'Source changes detected; scheduling one debounced restart', { files: summary });
    queueWorkerRestart('source update', paths).catch(error => {
      log('fatal', 'Hot reload failed', { message: error.message });
      void shutdown(1);
    });
  }, RELOAD_DEBOUNCE_MS);
}

async function shutdown(exitCode = 0) {
  if (shutdownPromise) return shutdownPromise;
  shuttingDown = true;
  shutdownPromise = (async () => {
    if (dependencyInstallController) dependencyInstallController.abort();
    if (dependencyInstallPromise) await dependencyInstallPromise.catch(() => {});
    if (restartTimer) clearTimeout(restartTimer);
    if (crashTimer) clearTimeout(crashTimer);
    restartTimer = null;
    crashTimer = null;

    if (watcher) {
      await watcher.close().catch(error => {
        log('error', 'Watcher shutdown failed', { message: error.message });
      });
      watcher = null;
    }

    let workerStopped = !orphanCleanupFailed;
    if (orphanCleanup) {
      try { await orphanCleanup; }
      catch { workerStopped = false; }
    }
    try {
      await stopWorker('supervisor shutdown');
    } catch (error) {
      workerStopped = false;
      log('fatal', 'Worker could not be stopped safely; refusing to release supervisor lock', {
        message: error.message,
        pid: worker?.pid || null
      });
    }

    if (workerStopped) await releaseSupervisorLock();
    process.exitCode = exitCode;
    log(exitCode === 0 ? 'info' : 'fatal', 'Supervisor shutdown complete', { exitCode });
  })();
  return shutdownPromise;
}

async function main() {
  await acquireSupervisorLock();

  process.once('SIGINT', () => void shutdown(0));
  process.once('SIGTERM', () => void shutdown(0));
  process.once('uncaughtException', error => {
    log('fatal', 'Uncaught supervisor exception', { message: error.message, stack: error.stack });
    void shutdown(1);
  });
  process.once('unhandledRejection', reason => {
    log('fatal', 'Unhandled supervisor rejection', { reason: String(reason) });
    void shutdown(1);
  });

  watcher = watch(WATCH_PATHS, {
    cwd: APP_ROOT,
    ignoreInitial: true,
    followSymlinks: false,
    persistent: true,
    depth: 12,
    atomic: 800,
    awaitWriteFinish: { stabilityThreshold: 700, pollInterval: 100 },
    ignored: [
      /(^|[\\/])\.git([\\/]|$)/,
      /(^|[\\/])node_modules([\\/]|$)/,
      /(^|[\\/])\.venv([\\/]|$)/,
      /(^|[\\/])venv([\\/]|$)/,
      /(^|[\\/])session([\\/]|$)/,
      /(^|[\\/])data([\\/]|$)/,
      /(^|[\\/])coverage([\\/]|$)/,
      /(^|[\\/])dist([\\/]|$)/,
      /(^|[\\/])build([\\/]|$)/,
      /(^|[\\/])\.cache([\\/]|$)/,
      /(^|[\\/])\.env(?:\\.|$)/,
      /(^|[\\/])[^/\\]+\\.tmp$/
    ]
  });

  watcher.on('all', (event, relativePath) => {
    if (['add', 'change', 'unlink'].includes(event)) scheduleSourceReload(event, relativePath);
  });
  watcher.on('error', error => {
    log('fatal', 'Chokidar watcher failed', { message: error.message });
    void shutdown(1);
  });

  await new Promise((resolve, reject) => {
    watcher.once('ready', resolve);
    watcher.once('error', reject);
  });

  log('info', 'Chokidar hot reload ready', {
    roots: WATCH_PATHS,
    debounceMs: RELOAD_DEBOUNCE_MS,
    workerGraceMs: WORKER_GRACE_MS,
    lockDir: LOCK_DIR
  });
  startWorker();
}

main().catch(async error => {
  log('fatal', 'Supervisor startup failed', { message: error.message, stack: error.stack });
  await shutdown(1);
});
