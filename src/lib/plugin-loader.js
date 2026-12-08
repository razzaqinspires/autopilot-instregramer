import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { logger } from './logger.js';

export async function loadPlugins(directory = './plugins') {
  const plugins = new Map();
  const absolute = path.resolve(directory);
  const entries = await readdir(absolute, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    try {
      const moduleUrl = pathToFileURL(path.join(absolute, entry.name)).href;
      const imported = await import(moduleUrl);
      const plugin = imported.default;
      if (!plugin?.name || !Array.isArray(plugin.commands) || typeof plugin.execute !== 'function') {
        throw new Error('Plugin must export { name, commands[], execute() }');
      }
      for (const command of plugin.commands) {
        const key = String(command).toLowerCase();
        if (plugins.has(key)) throw new Error(`Duplicate command: ${key}`);
        plugins.set(key, plugin);
      }
      logger.info({ plugin: plugin.name, commands: plugin.commands }, 'Plugin loaded');
    } catch (error) {
      logger.error({ file: entry.name, err: error }, 'Plugin skipped');
    }
  }
  logger.info({ commandCount: plugins.size }, 'Plugin loading completed');
  return plugins;
}
