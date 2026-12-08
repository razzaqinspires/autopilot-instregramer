import { config } from '../config.js';
import { getMediaMessage, getText, parseCommand } from '../lib/message.js';
import { downloadWhatsAppMedia, uploadPublicMedia } from '../lib/media.js';
import { publishImage, publishReel } from '../lib/instagram.js';
import { logger } from '../lib/logger.js';

const jidNumber = jid => (jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');

export async function handleMessage({ sock, message, plugins }) {
  if (!message?.message || message.key?.fromMe) return;
  const jid = message.key.remoteJid;
  if (!jid || jid === 'status@broadcast' || jid.endsWith('@g.us')) return;

  const sender = jidNumber(message.key.participant || jid);
  const text = getText(message);
  const parsed = parseCommand(text);
  if (!parsed) return;

  const isOwner = sender === config.ownerNumber;
  const reply = async value => sock.sendMessage(jid, { text: String(value) }, { quoted: message });

  if (!isOwner) {
    await reply('Perintah ini hanya tersedia untuk pemilik bot.');
    return;
  }

  const plugin = plugins.get(parsed.command);
  if (!plugin) return;
  if (plugin.ownerOnly && !isOwner) return reply('Akses ditolak.');

  try {
    await plugin.execute({
      sock, message, jid, sender, args: parsed.args,
      rawArgs: parsed.rawArgs, command: parsed.command, reply, config
    });
  } catch (error) {
    logger.error({ command: parsed.command, err: error }, 'Command failed');
    await reply(`Gagal menjalankan perintah: ${error.message}`);
  }
}

export async function publishFromMessage({ sock, message, reply, caption, type }) {
  const mediaMessage = getMediaMessage(message);
  if (!mediaMessage) {
    await reply(`Lampirkan media atau balas pesan media dengan perintah ${type === 'reel' ? '.igreel' : '.igpost'} <caption>.`);
    return;
  }

  const media = await downloadWhatsAppMedia(sock, mediaMessage);
  try {
    if (type === 'reel' && !media.isVideo) throw new Error('Perintah .igreel membutuhkan video.');
    if (type === 'image' && media.isVideo) throw new Error('Perintah .igpost membutuhkan gambar. Gunakan .igreel untuk video.');
    await reply('Media diterima. Mengunggah ke penyimpanan sementara...');
    const mediaUrl = await uploadPublicMedia(media.filePath, media.isVideo);
    await reply('Media siap. Meminta Instagram memublikasikan konten...');
    const mediaId = type === 'reel'
      ? await publishReel({ mediaUrl, caption })
      : await publishImage({ mediaUrl, caption });
    await reply(`Publikasi berhasil.\nJenis: ${type === 'reel' ? 'Instagram Reel' : 'Feed image'}\nMedia ID: ${mediaId}`);
  } finally {
    await media.cleanup();
  }
}
