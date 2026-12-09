import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { downloadWhatsAppMedia } from '../src/lib/media.js';
import { getMediaMessage } from '../src/lib/message.js';
import { enqueuePost, listPosts, cancelPost, retryPost } from '../src/lib/scheduler.js';

const fmt = job => [
  '#' + job.id,
  job.type.toUpperCase(),
  job.status,
  new Date(job.scheduledAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
  'attempts=' + job.attempts,
  job.url || '',
  job.lastError ? 'error=' + job.lastError : ''
].filter(Boolean).join(' | ');

export default {
  name: 'instagram-autopilot-queue',
  commands: ['igqueue'],
  ownerOnly: true,
  async execute(context) {
    const { args, rawArgs, message, sock, reply } = context;
    const action = (args[0] || 'help').toLowerCase();

    if (action === 'help') {
      await reply([
        'Instagram Autopilot Queue',
        '.igqueue add <ISO-8601 timezone> <image|reel> <caption> + lampirkan media',
        '.igqueue list',
        '.igqueue cancel <job-id>',
        '.igqueue retry <job-id>',
        'Contoh: .igqueue add 2026-12-10T09:00:00+07:00 image Caption #tag',
        'Jadwal minimal 1 menit dari sekarang. Queue lokal, maksimal 100 pekerjaan aktif.'
      ].join('\n'));
      return;
    }

    if (action === 'list') {
      const items = listPosts();
      await reply(items.length ? items.slice(0, 20).map(fmt).join('\n\n') : 'Queue kosong.');
      return;
    }

    if (action === 'cancel' || action === 'retry') {
      const id = args[1];
      if (!id) throw new Error('Sertakan job ID.');
      const job = action === 'cancel' ? await cancelPost(id) : await retryPost(id);
      await reply('Queue diperbarui: ' + fmt(job));
      return;
    }

    if (action !== 'add') throw new Error('Subcommand tidak dikenal. Gunakan .igqueue help.');
    const match = rawArgs.match(/^add\s+(\S+)\s+(image|reel)\s+([\s\S]+)$/i);
    if (!match) throw new Error('Format: .igqueue add <ISO-8601 timezone> <image|reel> <caption>.');
    const [, scheduledAt, type, caption] = match;
    if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(scheduledAt)) {
      throw new Error('Timezone wajib dicantumkan, contoh 2026-12-10T09:00:00+07:00.');
    }

    const mediaMessage = getMediaMessage(message);
    if (!mediaMessage) throw new Error('Lampirkan gambar/video bersama perintah atau balas pesan media.');
    const media = await downloadWhatsAppMedia(sock, mediaMessage);
    try {
      if (type.toLowerCase() === 'image' && media.isVideo) throw new Error('Jenis image tidak menerima video.');
      if (type.toLowerCase() === 'reel' && !media.isVideo) throw new Error('Jenis reel membutuhkan video MP4.');
      const job = await enqueuePost({ sourcePath: media.filePath, type: type.toLowerCase(), caption, scheduledAt });
      await reply('Postingan masuk antrean autopilot.\n' + fmt(job) + '\nMedia disalin ke penyimpanan queue lokal.');
    } finally {
      await media.cleanup();
    }
  }
};
