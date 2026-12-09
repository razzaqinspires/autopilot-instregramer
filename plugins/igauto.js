import {
  getAutopilotStatus,
  scanAutopilotInbox,
  setAutopilotEnabled,
  setAutopilotHashtags
} from '../src/lib/autopilot.js';
import { discoverHashtagCandidates, listDiscoveredCandidates } from '../src/lib/meta-discovery.js';

const formatStatus = status => [
  'Instagram Autopilot: ' + (status.enabled ? 'ENABLED' : 'DISABLED'),
  'Hashtags: ' + (status.hashtags.length ? status.hashtags.map(tag => '#' + tag).join(' ') : '(belum diatur)'),
  'Timezone: ' + status.timezone,
  'Slots: ' + status.slots.join(' / '),
  'Batas harian: ' + status.maxDailyPosts,
  'Instagram login: ' + (status.instagramUsername ? '@' + status.instagramUsername : '(belum disinkronkan; jalankan .iglogin)'),
  'Watermark: ' + (status.watermarkUsername ? '@' + status.watermarkUsername : '(belum diatur)'),
  'Font otomatis: ' + (status.fontFile || 'FFmpeg Sans fallback'),
  'Profil font: ' + status.fontProfilePath,
  'Checkpoint source ID: ' + status.seenCount,
  'Queue menunggu: ' + status.queuedCount,
  'Immediate pertama: ' + (status.firstImmediatePending ? 'pending' : 'sudah digunakan'),
  'Inbox: ' + status.inboxPath,
  'Scan terakhir: ' + (status.lastScanAt || 'belum pernah'),
  'Discovery Meta terakhir: ' + (status.lastDiscoveryAt || 'belum pernah')
].join('\n');

export default {
  name: 'instagram-autopilot',
  commands: ['igauto'],
  ownerOnly: true,
  async execute({ args, rawArgs, reply }) {
    const action = (args[0] || 'status').toLowerCase();
    if (action === 'help') {
      await reply([
        'Instagram Autopilot',
        '.igauto status',
        '.igauto tags #hashtag1 #hashtag2',
        '.igauto on',
        '.igauto off',
        '.igauto scan',
        '.igauto discover',
        '.igauto candidates',
        '',
        'Masukkan video MP4 milik sendiri atau berlisensi ke data/autopilot/inbox/.',
        'Buat sidecar dengan nama sama dan ekstensi .json; wajib sourceId, rights=owned|licensed, hashtags[].',
        'Jika rights=licensed, sertakan licenseProof. Caption diteruskan dari sidecar.',
        'Video diproses dengan watermark lalu masuk ke queue maksimal 3 per hari.',
        'Fitur tidak mengunduh atau mengunggah ulang konten kreator lain tanpa izin.'
      ].join('\n'));
      return;
    }
    if (action === 'status') {
      await reply(formatStatus(await getAutopilotStatus()));
      return;
    }
    if (action === 'tags') {
      const value = rawArgs.replace(/^tags\s*/i, '').trim();
      const status = await setAutopilotHashtags(value);
      await reply('Hashtag target disimpan.\n' + formatStatus(status));
      return;
    }
    if (action === 'on') {
      const result = await setAutopilotEnabled(true);
      await reply('Autopilot diaktifkan. Scan inbox: ' + result.scanned + ', masuk queue: ' + result.queued + '.');
      return;
    }
    if (action === 'off') {
      await setAutopilotEnabled(false);
      await reply('Autopilot dinonaktifkan. Postingan yang sudah masuk queue tidak dibatalkan.');
      return;
    }
    if (action === 'discover') {
      const status = await getAutopilotStatus();
      const result = await discoverHashtagCandidates(status.hashtags);
      await reply('Official Meta hashtag discovery selesai. Hashtag: ' + result.hashtagsChecked + ', kandidat baru: ' + result.discovered + ', total checkpoint: ' + result.total + '. Kandidat hanya metadata untuk ditinjau; bukan izin repost.');
      return;
    }
    if (action === 'candidates') {
      const items = await listDiscoveredCandidates(10);
      await reply(items.length ? items.map(item => [
        item.id,
        item.mediaType || 'UNKNOWN',
        item.username ? '@' + item.username : '',
        item.hashtag ? '#' + item.hashtag : '',
        item.permalink || '',
        'reuse=' + item.reuseStatus
      ].filter(Boolean).join(' | ')).join('\n\n') : 'Belum ada kandidat discovery.');
      return;
    }
    if (action === 'scan') {
      const result = await scanAutopilotInbox();
      await reply('Scan selesai. File video: ' + result.scanned + ', pekerjaan baru: ' + result.queued + '.');
      return;
    }
    throw new Error('Subcommand tidak dikenal. Gunakan .igauto help.');
  }
};
