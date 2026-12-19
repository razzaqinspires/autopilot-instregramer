import { config } from '../config.js';
import { isOwnerSelfChat, isSelfAccessCommandAllowed } from '../lib/owner.js';
import { getRuntimeConfig } from '../lib/runtime-config.js';
import { getMediaMessage, getText, parseCommand } from '../lib/message.js';
import { downloadWhatsAppMedia } from '../lib/media.js';
import { publishImage, publishReel } from '../lib/instagram.js';
import { logger } from '../lib/logger.js';
import { resolvePrivateSenderPhone } from '../lib/identity.js';
import { sendWhatsAppMessage } from '../lib/whatsapp-send.js';
import { canRunCommand } from '../lib/command-access.js';
import { createAntiSpam } from '../lib/anti-spam.js';
import { createCommandCooldown } from '../lib/command-cooldown.js';
import { suggestCommand } from '../lib/command-similarity.js';
import { getCommandPolicy } from '../lib/workload-policy.js';

const antiSpam = createAntiSpam();
const cooldownCheck = createCommandCooldown();

const PHONE_JID_SUFFIXES = ['@s.whatsapp.net', '@c.us', '@hosted'];

const normalizeJid = value =>
  typeof value === 'string' ? value.toLowerCase().replace(/:\d+(?=@)/, '') : '';

const isPhoneNumberJid = value =>
  typeof value === 'string' && PHONE_JID_SUFFIXES.some(suffix => value.toLowerCase().endsWith(suffix));

const cropJid = value => {
  if (typeof value !== 'string' || !value) return 'unknown';
  return value.split('@')[0].split(':')[0] || 'unknown';
};

const phoneNumberFromJid = value => {
  if (!isPhoneNumberJid(value)) return null;
  return cropJid(value).replace(/\D/g, '') || null;
};

function unique(values) {
  return [...new Set(values.filter(value => typeof value === 'string' && value.length).map(normalizeJid))];
}

async function resolveSenderIdentity(sock, message, isGroup) {
  const key = message.key || {};

  // v7+ may expose the phone-number JID directly as *_Pn, or as *_Alt.
  // Never interpret the numeric portion of an @lid as a phone number.
  const pnCandidates = isGroup
    ? [key.participantPn, key.participantAlt, key.senderPn, key.participant]
    : key.fromMe
      ? [sock?.user?.id, sock?.user?.lid]
      : [key.remoteJid, key.remoteJidPn, key.remoteJidAlt, key.senderPn];

  const candidateJids = unique([
    ...pnCandidates,
    key.participant,
    key.participantAlt,
    key.participantPn,
    key.remoteJid,
    key.remoteJidAlt,
    key.remoteJidPn,
    key.senderPn
  ]);

  let phoneJid = pnCandidates.find(isPhoneNumberJid) || null;

  // LID -> PN is a local cached lookup only; WhatsApp does not provide a
  // general reverse network lookup for an unknown LID.
  const lidCandidate = isGroup
    ? (key.participant || key.participantAlt || key.participantPn)
    : (key.remoteJid || key.remoteJidAlt || key.remoteJidPn);

  if (!phoneJid && typeof lidCandidate === 'string' && lidCandidate.endsWith('@lid')) {
    try {
      phoneJid = await sock.signalRepository?.lidMapping?.getPNForLID?.(normalizeJid(lidCandidate));
    } catch (error) {
      logger.debug({ err: error }, 'Cached LID-to-phone lookup failed');
    }
  }

  const accountPhone = phoneNumberFromJid(sock?.user?.id);
  const sender = (isGroup ? phoneNumberFromJid(phoneJid) : resolvePrivateSenderPhone(key, sock?.user?.id))
    || phoneNumberFromJid(phoneJid)
    || (message.key?.fromMe ? accountPhone || config.ownerNumber : null);

  // Both configured identities are authorized: the external owner phone
  // and the WhatsApp account linked as the bot through pairing/QR.
  const authorizedNumbers = new Set([config.ownerNumber, config.pairingNumber].filter(Boolean));
  const ownerLids = [];
  for (const number of authorizedNumbers) {
    try {
      const lid = await sock.signalRepository?.lidMapping?.getLIDForPN?.(
        number + '@s.whatsapp.net'
      );
      if (lid) ownerLids.push(normalizeJid(lid));
    } catch (error) {
      logger.debug({ err: error }, 'Authorized PN-to-LID lookup failed');
    }
  }

  const isOwner = authorizedNumbers.has(sender) ||
    ownerLids.some(lid => candidateJids.includes(lid)) ||
    Boolean(message.key?.fromMe && authorizedNumbers.has(accountPhone));

  return { sender, isOwner, candidateJids };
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

  const identity = await resolveSenderIdentity(sock, message, isGroup);
  const participantJids = unique([
    message.key?.participantPn,
    message.key?.participantAlt,
    message.key?.participant,
    message.key?.senderPn
  ]);

  const groupParticipant = groupMetadata?.participants?.find(participant =>
    [participant.id, participant.phoneNumber, participant.lid]
      .filter(Boolean)
      .some(value => participantJids.includes(normalizeJid(value)))
  );

  const senderName = message.pushName
    || groupParticipant?.name
    || groupParticipant?.notify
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

function logCommand(context, parsed) {
  const details = {
    scope: context.isGroup ? 'GROUP' : 'PRIVATE',
    sender: context.senderName,
    number: context.sender || 'unresolved',
    command: parsed.command
  };
  if (context.isGroup) {
    details.group = context.groupName;
    details.groupId = context.groupId;
  }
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
  logCommand(context, parsed);

  if (message.key?.fromMe && !context.isGroup &&
      !isOwnerSelfChat({ sock, jid, ownerNumber: config.pairingNumber })) {
    logger.warn({ command: parsed.command }, 'Outgoing command outside owner self-chat ignored');
    return;
  }

  if (message.key?.fromMe && context.isGroup &&
      phoneNumberFromJid(sock?.user?.id) !== config.pairingNumber) {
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
      sendWhatsAppMessage(
        sock,
        jid,
        { text: String(value) },
        { quoted: message },
        error => logger.warn({
          statusCode: error?.output?.statusCode ?? error?.statusCode ?? null
        }, 'WhatsApp reply skipped because the socket is closed')
      );
    await reply('Self-access sedang DISABLED. Owner dapat mengaktifkannya kembali dengan ' + config.prefixes[0] + 'selfaccess on.');
    return;
  }

  const plugin = plugins.get(parsed.command);
  if (!plugin) {
    const suggestion = suggestCommand(parsed.command, [...plugins.keys()]);
    if (suggestion && (context.isOwner || runtimeConfig.accessMode === 'public')) {
      const replyUnknown = async value => sendWhatsAppMessage(sock, jid, { text: String(value) }, { quoted: message });
      await replyUnknown('Perintah tidak ditemukan. Mungkin maksud Anda: ' + config.prefixes[0] + suggestion.command + ' (' + suggestion.percent + '%).');
    }
    logger.warn({ command: parsed.command, scope: context.isGroup ? 'GROUP' : 'PRIVATE' }, 'Unknown command');
    return;
  }

  const policy = canRunCommand({
    policy: plugin.commandPolicies?.[parsed.command] || (plugin.ownerOnly === false
      ? { access: 'public', scope: ['private', 'group'] }
      : { access: 'owner', scope: ['private', 'group'] }),
    context: { ...context, isBot: message.key?.fromMe === true },
    runtimeConfig
  });
  if (!policy.allowed) {
    logger.warn({ command: parsed.command, reason: policy.reason, sender: context.sender || 'unresolved' }, 'Command access denied');
    return;
  }

  const spam = antiSpam(context.sender || jid);
  if (!spam.allowed) {
    if (spam.notify) {
      const replySpam = async value => sendWhatsAppMessage(sock, jid, { text: String(value) }, { quoted: message });
      await replySpam('Terlalu banyak pesan dalam waktu singkat. Coba lagi dalam ' + Math.ceil(spam.retryAfterMs / 1000) + ' detik.');
    }
    return;
  }

  const workload = await getCommandPolicy(parsed.command, {
    name: parsed.command,
    workload: plugin.commandWorkloads?.[parsed.command] || plugin.workload || 'light',
    description: plugin.commandDescriptions?.[parsed.command] || plugin.description || ''
  });
  const cooldown = cooldownCheck({
    sender: context.sender || jid,
    command: parsed.command,
    cooldownMs: workload.cooldownMs
  });
  if (!cooldown.allowed) {
    if (cooldown.notify) {
      const replyCooldown = async value => sendWhatsAppMessage(sock, jid, { text: String(value) }, { quoted: message });
      await replyCooldown('Perintah sedang cooldown. Coba lagi dalam ' + Math.ceil(cooldown.retryAfterMs / 1000) + ' detik.');
    }
    return;
  }

  const reply = async value =>
    sendWhatsAppMessage(
      sock,
      jid,
      { text: String(value) },
      { quoted: message },
      error => logger.warn({
        statusCode: error?.output?.statusCode ?? error?.statusCode ?? null
      }, 'WhatsApp reply skipped because the socket is closed')
    );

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
      config,
      plugins,
      isOwner: context.isOwner,
      isBot: message.key?.fromMe === true,
      isGroup: context.isGroup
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
