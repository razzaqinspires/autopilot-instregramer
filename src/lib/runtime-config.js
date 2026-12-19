import { mkdir, readFile, rename, writeFile, chmod } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const DEFAULT_STATE = Object.freeze({
  schemaVersion: 2,
  selfAccessEnabled: true,
  accessMode: 'private',
  updatedAt: null
});

let activePath = path.resolve(process.env.RUNTIME_CONFIG_FILE || './data/configuration.json');
let state = { ...DEFAULT_STATE };
let initialized = false;
let writeQueue = Promise.resolve();

function validateState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Runtime configuration must be a JSON object.');
  }
  if (![1, 2].includes(value.schemaVersion) || typeof value.selfAccessEnabled !== 'boolean') {
    throw new Error('Unsupported or invalid runtime configuration schema. Back up data/configuration.json and inspect it before restarting.');
  }
  return {
    schemaVersion: 2,
    selfAccessEnabled: value.selfAccessEnabled,
    accessMode: value.accessMode === 'public' ? 'public' : 'private',
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null
  };
}

async function persist(nextState) {
  const directory = path.dirname(activePath);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporaryPath = path.join(directory, '.' + path.basename(activePath) + '.' + randomUUID() + '.tmp');
  const payload = JSON.stringify(nextState, null, 2) + '\n';

  try {
    await writeFile(temporaryPath, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await chmod(temporaryPath, 0o600).catch(() => {});
    await rename(temporaryPath, activePath);
    await chmod(activePath, 0o600).catch(() => {});
  } catch (error) {
    await import('node:fs/promises').then(fs => fs.unlink(temporaryPath).catch(() => {}));
    throw error;
  }
}

export async function initializeRuntimeConfig(options = {}) {
  if (options.filePath) activePath = path.resolve(options.filePath);
  if (initialized) return getRuntimeConfig();

  try {
    const raw = await readFile(activePath, 'utf8');
    state = validateState(JSON.parse(raw));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new Error('Cannot load runtime configuration at ' + activePath + ': ' + error.message);
    }
    state = { ...DEFAULT_STATE, updatedAt: new Date().toISOString() };
    await persist(state);
  }

  initialized = true;
  return getRuntimeConfig();
}

export function getRuntimeConfig() {
  return Object.freeze({ ...state });
}

export function getRuntimeConfigPath() {
  return activePath;
}

export async function setAccessMode(mode) {
  if (!['private', 'public'].includes(mode)) throw new TypeError('accessMode must be private or public.');
  if (!initialized) await initializeRuntimeConfig();
  const nextState = { ...state, schemaVersion: 2, accessMode: mode, updatedAt: new Date().toISOString() };
  const operation = writeQueue.then(async () => {
    await persist(nextState);
    state = nextState;
    return getRuntimeConfig();
  });
  writeQueue = operation.catch(() => {});
  return operation;
}

export async function setSelfAccessEnabled(enabled) {
  if (typeof enabled !== 'boolean') throw new TypeError('selfAccessEnabled must be boolean.');
  if (!initialized) await initializeRuntimeConfig();

  const nextState = {
    schemaVersion: 2,
    selfAccessEnabled: enabled,
    accessMode: state.accessMode || 'private',
    updatedAt: new Date().toISOString()
  };

  const operation = writeQueue.then(async () => {
    await persist(nextState);
    state = nextState;
    return getRuntimeConfig();
  });

  writeQueue = operation.catch(() => {});
  return operation;
}

// Test-only isolated store constructor; it does not change production state.
export function createRuntimeConfigStore(filePath) {
  let localState = { ...DEFAULT_STATE };
  let ready = false;
  let queue = Promise.resolve();
  const resolvedPath = path.resolve(filePath);

  async function save(next) {
    await mkdir(path.dirname(resolvedPath), { recursive: true, mode: 0o700 });
    const tmp = resolvedPath + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(tmp, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await rename(tmp, resolvedPath);
      await chmod(resolvedPath, 0o600).catch(() => {});
    } catch (error) {
      const fs = await import('node:fs/promises');
      await fs.unlink(tmp).catch(() => {});
      throw error;
    }
  }

  return {
    async initialize() {
      if (ready) return { ...localState };
      try {
        localState = validateState(JSON.parse(await readFile(resolvedPath, 'utf8')));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        localState = { ...DEFAULT_STATE, updatedAt: new Date().toISOString() };
        await save(localState);
      }
      ready = true;
      return { ...localState };
    },
    get() {
      return { ...localState };
    },
    setSelfAccessEnabled(enabled) {
      if (typeof enabled !== 'boolean') throw new TypeError('selfAccessEnabled must be boolean.');
      if (!ready) throw new Error('Store is not initialized.');
      const next = { schemaVersion: 1, selfAccessEnabled: enabled, updatedAt: new Date().toISOString() };
      const operation = queue.then(async () => {
        await save(next);
        localState = next;
        return { ...localState };
      });
      queue = operation.catch(() => {});
      return operation;
    }
  };
}
