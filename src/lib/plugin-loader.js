import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { logger } from './logger.js';

const COMMAND_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

export async function loadPlugins(directory = './plugins') {
  const plugins = new Map();
  const absolute = path.resolve(directory);
  const entries = await readdir(absolute, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
    try {
      const moduleUrl = pathToFileURL(path.join(absolute, entry.name)).href;
      const imported = await import(moduleUrl);
      const plugin = imported.default;
      if (!plugin?.name || !Array.isArray(plugin.commands) || !plugin.commands.length ||
          typeof plugin.execute !== 'function') {
        throw new Error('Plugin must export { name, commands[], execute() }');
      }

      const commands = plugin.commands.map(command => String(command).trim().toLowerCase());
      if (commands.some(command => !COMMAND_PATTERN.test(command))) {
        throw new Error('Plugin contains an invalid command name.');
      }
      if (new Set(commands).size !== commands.length) {
        throw new Error('Plugin contains duplicate commands.');
      }
      const collision = commands.find(command => plugins.has(command));
      if (collision) throw new Error(`Duplicate command: ${collision}`);

      // Validate the complete manifest before registering any command. A
      // malformed plugin can no longer leave a partially registered command.
      for (const command of commands) plugins.set(command, plugin);
      logger.info({ plugin: plugin.name, commands }, 'Plugin loaded');
    } catch (error) {
      logger.error({ file: entry.name, err: error }, 'Plugin skipped');
    }
  }

  const loaded = [...new Set(plugins.values())];
  Object.defineProperty(plugins, 'menuEntries', {
    enumerable: false,
    value: loaded.flatMap(plugin => plugin.commands.map(command => ({
      command: String(command).toLowerCase(),
      section: plugin.menuSection || plugin.name,
      description: plugin.commandDescriptions?.[String(command).toLowerCase()] || plugin.description || 'Perintah plugin ' + plugin.name,
      policy: plugin.commandPolicies?.[String(command).toLowerCase()] || {
        access: plugin.ownerOnly === false ? 'public' : 'owner',
        scope: ['private', 'group']
      },
      workload: plugin.commandWorkloads?.[String(command).toLowerCase()] || plugin.workload || 'light',
      energyCost: Number(plugin.energyCosts?.[String(command).toLowerCase()] || 0)
    })))
  });
  logger.info({ pluginCount: loaded.length, commandCount: plugins.size }, 'Plugin loading completed');
  return plugins;
}
