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

const normalizeJid = value =>
  typeof value === 'string' ? value.replace(/:\d+(?=@)/, '') : value;

const cropJid = value => {
  if (typeof value !== 'string' || !value) return 'unknown';
  return value.split('@')[0].split(':')[0] || 'unknown';
};

const phoneNumberFromJid = jid => {
  if (!isPhoneNumberJid(jid)) return null;
  const number = cropJid(jid).replace(/\D/g, '');
  return number || null;
};

async function resolveSenderIdentity(sock, message) {
  const key = message.key || {};
  const primaryJid = key.participant || key.remoteJid || null;
  const alternateJid = key.participantAlt || key.remoteJidAlt || null;
  const candidates = [primaryJid, alternateJid].filter(Boolean).map(normalizeJid);
  let phoneJid = candidates.find(isPhoneNumberJid) || null;

  if (!phoneJid && primaryJid?.endsWith('@lid')) {
    try {
      phoneJid = await sock.signalRepository?.lidMapping?.getPNForLID?.(normalizeJid(primaryJid));
    } catch (error) {
      logger.debug({ err: error }, 'Sender phone mapping unavailable');
    }
  }

  const sender = phoneNumberFromJid(phoneJid);
  let ownerLid = null;
  if (config.ownerNumber) {
    try {
      ownerLid = await sock.signalRepository?.lidMapping?.getLIDForPN?.(
        config.ownerNumber + '@s.whatsapp.net'
      );
    } catch (error) {
      logger.debug({ err: error }, 'Owner phone mapping unavailable');
    }
  }

  const accountPhone = phoneNumberFromJid(sock?.user?.id);
  const isOwner = sender === config.ownerNumber ||
    Boolean(ownerLid && candidates.includes(normalizeJid(ownerLid))) ||
    Boolean(message.key?.fromMe && accountPhone === config.ownerNumber);

  return { primaryJid, alternateJid, sender: sender || (message.key?.fromMe ? config.ownerNumber : null), isOwner };
}

async function getCommandContext(sock, message, jid) {
  const isGroup = jid.endsWith('@g.us');
  let groupMetadata = null;
  if (isGroup) {
    try {
      groupMetadata = await sock.groupMetadata(jid);
    } catch (error) {
      logger.debug({ err: error, groupId: cropJid(jid) }, 'Group metadata lookup failed');
    }
  }

  const identity = await resolveSenderIdentity(sock, message);
  const senderName = message.pushName
    || groupMetadata?.participants?.find(participant =>
      [participant.id, participant.phoneNumber, participant.lid].filter(Boolean)
        .some(value => normalizeJid(value) === normalizeJid(message.key?.participant))
    )?.name
    || (message.key?.fromMe ? sock.user?.name : null)
    || 'Unknown user';

  return {
    ...identity,
    isGroup,
    groupName: groupMetadata?.subject || 'Unknown group',
    groupId: isGroup ? cropJid(jid) : null,
    senderName
  };
}

function logCommand(context, parsed, jid) {
  const details = {
    scope: context.isGroup ? 'GROUP' : 'PRIVATE',
    chatId: context.isGroup ? context.groupId : cropJid(jid),
    sender: context.senderName,
    number: context.sender || 'unresolved',
    command: parsed.command
  };
  if (context.isGroup) details.group = context.groupName;
  logger.info(details, context.isGroup ? 'Group command received' : 'Private command received');
}

export async function handleMessage({ sock, message, plugins }) {
  if (!message?.message) return;

  const jid = message.key?.remoteJid;
  if (!jid || jid === 'status@broadcast') return;

  const parsed = parseCommand(getText(message));
  // Ordinary chat messages are intentionally not logged or processed.
  if (!parsed) return;

  const context = await getCommandContext(sock, message, jid);
  logCommand(context, parsed, jid);

  if (!context.isOwner) {
    logger.warn({
      scope: context.isGroup ? 'GROUP' : 'PRIVATE',
      command: parsed.command,
      sender: context.senderName,
      number: context.sender || 'unresolved'
    }, 'Unauthorized command ignored');
    return;
  }

  // fromMe is valid only for the account's own private self-chat or a group
  // message authored by the linked owner account.
  if (message.key?.fromMe && !context.isGroup &&
      !isOwnerSelfChat({ sock, jid, ownerNumber: config.ownerNumber })) {
    logger.warn({ command: parsed.command, chatId: cropJid(jid) }, 'Outgoing command outside owner self-chat ignored');
    return;
  }

  if (message.key?.fromMe && context.isGroup && phoneNumberFromJid(sock?.user?.id) !== config.ownerNumber) {
    logger.warn({ command: parsed.command, groupId: cropJid(jid) }, 'Outgoing group command rejected: account mismatch');
    return;
  }

  const runtimeConfig = getRuntimeConfig();
  if (
    message.key?.fromMe &&
    !context.isGroup &&
    !isSelfAccessCommandAllowed(runtimeConfig.selfAccessEnabled, parsed.command)
  ) {
    const reply = async value =>
      sock.sendMessage(jid, { text: String(value) }, { quoted: message });
    await reply('Self-access sedang DISABLED. Owner dapat mengaktifkannya kembali dengan ' + config.prefixes[0] + 'selfaccess on.');
    return;
  }

  const plugin = plugins.get(parsed.command);
  if (!plugin) {
    logger.warn({ command: parsed.command, scope: context.isGroup ? 'GROUP' : 'PRIVATE' }, 'Unknown command');
    return;
  }

  const reply = async value =>
    sock.sendMessage(jid, { text: String(value) }, { quoted: message });

  try {
    await plugin.execute({
      sock,
      message,
      jid,
      sender: context.sender,
      args: parsed.args,
      rawArgs: parsed.rawArgs,
      command: parsed.command,
      reply,
      config
    });
    logger.info({ command: parsed.command, scope: context.isGroup ? 'GROUP' : 'PRIVATE' }, 'Command completed');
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
