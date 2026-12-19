import { getRuntimeConfig } from '../src/lib/runtime-config.js';

export default {
  name: 'help',
  commands: ['help', 'menu'],
  ownerOnly: false,
  menuSection: 'HELP',
  commandPolicies: {
    help: { access: 'public', scope: ['private', 'group'] },
    menu: { access: 'public', scope: ['private', 'group'] }
  },
  commandDescriptions: {
    help: 'Tampilkan daftar perintah yang dapat diakses',
    menu: 'Tampilkan Command Center'
  },
  async execute({ reply, config, plugins }) {
    const runtime = getRuntimeConfig();
    const prefix = config.prefixes[0];
    const entries = (Array.isArray(plugins?.menuEntries) ? plugins.menuEntries : [])
      .filter(entry => entry.command !== 'help' && entry.command !== 'menu');
    const sections = new Map();
    for (const entry of entries) {
      const policy = entry.policy || { access: 'owner', scope: ['private'] };
      const access = policy.access || 'owner';
      if (access === 'owner') continue;
      const section = String(entry.section || 'OTHER').toUpperCase();
      if (!sections.has(section)) sections.set(section, []);
      sections.get(section).push({ ...entry, access, scope: policy.scope || ['private'] });
    }
    const lines = [config.botName + ' — COMMAND CENTER', 'Mode: ' + (runtime.accessMode || 'private').toUpperCase(), ''];
    for (const [section, commands] of sections) {
      lines.push('[' + section + ']');
      for (const entry of commands) {
        const marker = entry.access === 'public' ? '🌐' : '👥';
        lines.push(marker + ' ' + prefix + entry.command + ' — ' + entry.description);
      }
      lines.push('');
    }
    lines.push('Owner commands: .mode, .selfaccess (owner only).');
    lines.push('⚡ Energy · 👑 Owner · 🌐 Public · 👥 Group');
    lines.push('Menu interaktif mungkin tidak didukung semua klien; gunakan command teks di atas.');
    await reply(lines.join('\\n'));
  }
};
