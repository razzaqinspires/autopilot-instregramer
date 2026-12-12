export default {
  name: 'help',
  commands: ['help', 'menu'],
  ownerOnly: true,
  menuSection: 'HELP',
  commandDescriptions: {
    help: 'Tampilkan daftar perintah aktif',
    menu: 'Tampilkan daftar perintah aktif'
  },
  async execute({ reply, config, plugins }) {
    const prefix = config.prefixes[0];
    const entries = Array.isArray(plugins?.menuEntries) ? plugins.menuEntries : [];
    const groups = new Map();
    for (const entry of entries) {
      if (['help', 'menu'].includes(entry.command)) continue;
      const section = String(entry.section || 'OTHER').toUpperCase();
      if (!groups.has(section)) groups.set(section, []);
      groups.get(section).push(entry);
    }

    const lines = [`*${config.botName} — Command Center*`, ''];
    for (const [section, commands] of groups) {
      lines.push('*' + section + '*');
      for (const entry of commands) {
        lines.push(prefix + entry.command + ' — ' + entry.description);
      }
      lines.push('');
    }

    lines.push(
      '*OWNER OPERATOR CONSOLE*',
      '$ help — daftar perintah CLI yang diizinkan',
      '$ git status / $ git log / $ git pull',
      '$ npm test / $ npm run check:all',
      '=> <expression> — evaluator ekspresi terbatas',
      '',
      '*BOT CONTROL*',
      prefix + 'selfaccess status / on / off — kontrol akses self-chat',
      prefix + 'ping — cek bot',
      '',
      'Menu ini dibuat dari plugin yang berhasil dimuat pada startup.',
      'Default self-access: ENABLED. Konfigurasi: data/configuration.json.',
      'Kontrol hanya untuk owner melalui chat Pesan ke diri sendiri.',
      'Autopilot inbox hanya menerima konten milik sendiri atau berlisensi.',
      'Downloader lokal hanya untuk Reel publik yang boleh Anda simpan; tidak ada auto-publish.'
    );
    await reply(lines.join('\n'));
  }
};
