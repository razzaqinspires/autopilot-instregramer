import {
  getRuntimeConfig,
  getRuntimeConfigPath,
  setSelfAccessEnabled
} from '../src/lib/runtime-config.js';

export default {
  name: 'self-access-control',
  commands: ['selfaccess', 'self-access'],
  ownerOnly: true,
  async execute({ args, reply, config }) {
    const action = String(args[0] || 'status').toLowerCase();

    if (action === 'status') {
      const current = getRuntimeConfig();
      await reply([
        '*Self-access configuration*',
        'Status: ' + (current.selfAccessEnabled ? 'ENABLED' : 'DISABLED'),
        'Default: ENABLED',
        'Storage: ' + getRuntimeConfigPath(),
        '',
        'Gunakan ' + config.prefixes[0] + 'selfaccess on atau ' + config.prefixes[0] + 'selfaccess off.'
      ].join('\n'));
      return;
    }

    if (['on', 'enable', 'enabled'].includes(action)) {
      const current = await setSelfAccessEnabled(true);
      await reply('Self-access ENABLED. Konfigurasi berhasil disimpan ke JSON. Bot dapat memproses perintah pada chat dirinya sendiri.');
      return;
    }

    if (['off', 'disable', 'disabled'].includes(action)) {
      const current = await setSelfAccessEnabled(false);
      await reply('Self-access DISABLED. Perintah biasa pada chat dirinya sendiri akan diabaikan. Command .selfaccess tetap aktif agar owner dapat mengaktifkannya kembali.');
      return;
    }

    await reply([
      'Penggunaan:',
      config.prefixes[0] + 'selfaccess status',
      config.prefixes[0] + 'selfaccess on',
      config.prefixes[0] + 'selfaccess off'
    ].join('\n'));
  }
};
