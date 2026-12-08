import { config } from '../config.js';
import { getMediaMessage, getText, parseCommand } from '../lib/message.js';
import { downloadWhatsAppMedia } from '../lib/media.js';
import { publishImage, publishReel } from '../lib/instagram.js';
import { logger } from '../lib/logger.js';

const isPhoneNumberJid = jid =>
  typeof jid === 'string' &&
  (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@hosted'));

const phoneNumberFromJid = jid => {
  if (!isPhoneNumberJid(jid)) return null;
  const localPart = jid.slice(0, jid.indexOf('@')).split(':')[0];
  const number = localPart.replace(/\D/g, '');
  return number || null;
};

const normalizeJid = value =>
  typeof value === 'string' ? value.replace(/:\d+(?=@)/, '') : value;

async function resolveSenderIdentity(sock, message) {
  const key = message.key || {};
  const primaryJid = key.participant || key.remoteJid || null;
  const alternateJid = key.participantAlt || key.remoteJidAlt || null;
  const candidates = [primaryJid, alternateJid].filter(Boolean).map(normalizeJid);

  // Baileys 7.x may deliver a LID as the primary JID. Prefer the explicit
  // alternate PN supplied by MessageKey when it exists.
  let phoneJid = candidates.find(isPhoneNumberJid) || null;

  // Otherwise resolve only through Baileys' locally learned PN↔LID mapping.
  // A LID is opaque; its numeric portion is NOT a phone number.
  if (!phoneJid && primaryJid?.endsWith('@lid')) {
    try {
      phoneJid = await sock.signalRepository?.lidMapping?.getPNForLID(normalizeJid(primaryJid));
    } catch (error) {
      logger.debug({ err: error, lid: primaryJid }, 'Could not resolve sender LID to PN');
    }
  }

  const sender = phoneNumberFromJid(phoneJid);
  let ownerLid = null;

  // Also support owner messages delivered as LID when the owner mapping
  // has already been learned and stored by Baileys.
  if (config.ownerNumber) {
    try {
      ownerLid = await sock.signalRepository?.lidMapping?.getLIDForPN(
        \`${config.ownerNumber}@s.whatsapp.net\`
      );
    } catch (error) {
      logger.debug({ err: error }, 'Could not resolve owner PN to LID');
    }
  }

  return {
    primaryJid,
    alternateJid,
    sender,
    isOwner: sender === config.ownerNumber ||
      Boolean(ownerLid && candidates.includes(normalizeJid(ownerLid)))
  };
}

export async function handleMessage({ sock, message, plugins }) {
  if (!message?.message || message.key?.fromMe) return;
  const jid = message.key.remoteJid;
  if (!jid || jid === 'status@broadcast' || jid.endsWith('@g.us')) return;

  const identity = await resolveSenderIdentity(sock, message);
  const { sender, isOwner } = identity;
  const parsed = parseCommand(getText(message));
  if (!parsed) return;

  if (!sender && !isOwner) {
    logger.debug(
      { remoteJid: jid, participant: message.key.participant },
      'Sender phone number is not available from this LID mapping; owner-only command denied'
    );
  }

  const reply = async value => sock.sendMessage(jid, { text: String(value) }, { quoted: message });
  if (!isOwner) {
    await reply('Perintah ini hanya tersedia untuk pemilik bot.');
    return;
  }

  const plugin = plugins.get(parsed.command);
  if (!plugin) return;
  try {
    await plugin.execute({
      sock, message, jid, sender, args: parsed.args,
      rawArgs: parsed.rawArgs, command: parsed.command, reply, config
    });
  } catch (error) {
    logger.error({ command: parsed.command, err: error }, 'Command failed');
    await reply(\`Gagal menjalankan perintah: \${error.message}\`);
  }
}

export async function publishFromMessage({ sock, message, reply, caption, type }) {
  const mediaMessage = getMediaMessage(message);
  if (!mediaMessage) {
    await reply(\`Lampirkan media atau balas pesan media dengan perintah \${type === 'reel' ? '.igreel' : '.igpost'} <caption>.\`);
    return;
  }
  const media = await downloadWhatsAppMedia(sock, mediaMessage);
  try {
    if (type === 'reel' && !media.isVideo) throw new Error('Perintah .igreel membutuhkan video.');
    if (type === 'image' && media.isVideo) throw new Error('Perintah .igpost membutuhkan gambar. Gunakan .igreel untuk video.');
    if (type === 'reel' && !media.mime.includes('mp4')) throw new Error('Video untuk Reel harus berupa MP4.');
    await reply('Media diterima. Menghubungkan ke Instagram dengan login password dan sesi lokal...');
    const result = type === 'reel'
      ? await publishReel({ filePath: media.filePath, caption })
      : await publishImage({ filePath: media.filePath, caption });
    await reply([
      'Publikasi berhasil.',
      \`Jenis: \${type === 'reel' ? 'Instagram Reel' : 'Feed image'}\`,
      \`Media ID: \${result.media_id}\`,
      result.url ? \`URL: \${result.url}\` : ''
    ].filter(Boolean).join('\n'));
  } finally {
    await media.cleanup();
  }
}
