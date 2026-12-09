import { config } from '../config.js';
import { isOwnerSelfChat, isSelfAccessCommandAllowed } from '../lib/owner.js';
import { getRuntimeConfig } from '../lib/runtime-config.js';
import { getMediaMessage, getText, parseCommand } from '../lib/message.js';
import { downloadWhatsAppMedia } from '../lib/media.js';
import { publishImage, publishReel } from '../lib/instagram.js';
import { logger } from '../lib/logger.js';

const isPhoneNumberJid = jid =>
  typeof jid === 'string' &&
  (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@hosted') || jid.endsWith('@c.us'));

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

  // Prefer the alternate PN JID supplied by Baileys when the primary is a LID.
  let phoneJid = candidates.find(isPhoneNumberJid) || null;

  // A LID is opaque; never treat its numeric portion as a phone number.
  if (!phoneJid && primaryJid && primaryJid.endsWith('@lid')) {
    try {
      phoneJid = await sock.signalRepository?.lidMapping?.getPNForLID?.(normalizeJid(primaryJid));
    } catch (error) {
      logger.debug({ err: error, lid: primaryJid }, 'Could not resolve sender LID to PN');
    }
  }

  const sender = phoneNumberFromJid(phoneJid);
  let ownerLid = null;

  // Check the cached owner PN → LID mapping as a second owner-identification path.
  if (config.ownerNumber) {
    try {
      ownerLid = await sock.signalRepository?.lidMapping?.getLIDForPN?.(
        config.ownerNumber + '@s.whatsapp.net'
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
  if (!message?.message) return;

  const jid = message.key?.remoteJid;
  if (!jid || jid === 'status@broadcast' || jid.endsWith('@g.us')) return;

  const parsed = parseCommand(getText(message));
  if (!parsed) return;

  let identity;
  if (message.key?.fromMe) {
    // This is a self-bot: commands are intentionally sent to the account's
    // own "message yourself" chat. Do not accept fromMe commands in other chats.
    if (!isOwnerSelfChat({ sock, jid, ownerNumber: config.ownerNumber })) {
      logger.debug({ remoteJid: jid }, 'Ignored an outgoing command outside the owner self-chat');
      return;
    }
    identity = { sender: config.ownerNumber, isOwner: true };
  } else {
    identity = await resolveSenderIdentity(sock, message);
  }

  const { sender, isOwner } = identity;
  if (!isOwner) {
    logger.debug(
      { remoteJid: jid, sender: sender || 'unresolved' },
      'Ignored a command not sent by the configured owner'
    );
    return;
  }

  const runtimeConfig = getRuntimeConfig();
  if (
    message.key?.fromMe &&
    !isSelfAccessCommandAllowed(runtimeConfig.selfAccessEnabled, parsed.command)
  ) {
    const reply = async value =>
      sock.sendMessage(jid, { text: String(value) }, { quoted: message });
    await reply('Self-access sedang DISABLED. Owner dapat mengaktifkannya kembali dengan ' + config.prefixes[0] + 'selfaccess on.');
    return;
  }

  const plugin = plugins.get(parsed.command);
  if (!plugin) return;

  const reply = async value =>
    sock.sendMessage(jid, { text: String(value) }, { quoted: message });

  try {
    await plugin.execute({
      sock,
      message,
      jid,
      sender,
      args: parsed.args,
      rawArgs: parsed.rawArgs,
      command: parsed.command,
      reply,
      config
    });
  } catch (error) {
    logger.error({ command: parsed.command, err: error }, 'Command failed');
    await reply('Gagal menjalankan perintah: ' + error.message);
  }
}

export async function publishFromMessage({ sock, message, reply, caption, type }) {
  const mediaMessage = getMediaMessage(message);
  if (!mediaMessage) {
    const command = type === 'reel' ? '.igreel' : '.igpost';
    await reply('Lampirkan media atau balas pesan media dengan perintah ' + command + ' <caption>.');
    return;
  }

  const media = await downloadWhatsAppMedia(sock, mediaMessage);
  try {
    if (type === 'reel' && !media.isVideo) throw new Error('Perintah .igreel membutuhkan video.');
    if (type === 'image' && media.isVideo) {
      throw new Error('Perintah .igpost membutuhkan gambar. Gunakan .igreel untuk video.');
    }
    if (type === 'reel' && !media.mime.includes('mp4')) {
      throw new Error('Video untuk Reel harus berupa MP4.');
    }

    await reply('Media diterima. Menghubungkan ke Instagram dengan login password dan sesi lokal...');
    const result = type === 'reel'
      ? await publishReel({ filePath: media.filePath, caption })
      : await publishImage({ filePath: media.filePath, caption });

    await reply([
      'Publikasi berhasil.',
      'Jenis: ' + (type === 'reel' ? 'Instagram Reel' : 'Feed image'),
      'Media ID: ' + result.media_id,
      result.url ? 'URL: ' + result.url : ''
    ].filter(Boolean).join('\n'));
  } finally {
    await media.cleanup();
  }
}
