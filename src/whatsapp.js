import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import { config } from './config.js';
import { logger, baileysLogger } from './lib/logger.js';
import { loadPlugins } from './lib/plugin-loader.js';
import { handleMessage } from './handlers/message.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let activeSocket = null;
let reconnectTimer = null;
const seenMessageIds = new Set();
const outboundMessageIds = new Set();
const MAX_SEEN_MESSAGES = 2000;

function rememberMessage(id) {
  if (!id) return false;
  if (seenMessageIds.has(id)) return true;
  seenMessageIds.add(id);
  if (seenMessageIds.size > MAX_SEEN_MESSAGES) {
    const oldest = seenMessageIds.values().next().value;
    seenMessageIds.delete(oldest);
  }
  return false;
}

function rememberOutboundMessage(chatId, id) {
  if (!chatId || !id) return;
  const key = String(chatId) + ':' + String(id);
  outboundMessageIds.add(key);
  if (outboundMessageIds.size > MAX_SEEN_MESSAGES) {
    outboundMessageIds.delete(outboundMessageIds.values().next().value);
  }
}

function disconnectDetails(error) {
  return {
    statusCode: error?.output?.statusCode ?? error?.statusCode ?? null,
    message: error?.message || 'Unknown connection error'
  };
}

function scheduleReconnect(waitMs) {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    try {
      await startWhatsApp();
    } catch (error) {
      logger.error({ err: error }, 'WhatsApp reconnect startup failed');
      scheduleReconnect(5000);
    }
  }, waitMs);
}

function showQr(qr) {
  logger.info('Scan this QR code in WhatsApp → Linked devices → Link a device');
  qrcode.generate(qr, { small: true });
}

function formatPairingCode(code) {
  const value = String(code || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
  return value.match(/.{1,4}/g)?.join('-') || value;
}

export async function startWhatsApp() {
  const plugins = await loadPlugins('./plugins');
  logger.info(
    { pluginCount: new Set(plugins.values()).size, commandCount: plugins.size },
    'WhatsApp plugins ready'
  );

  const { state, saveCreds } = await useMultiFileAuthState(config.sessionDir);
  const sock = makeWASocket({
    auth: state,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    logger: baileysLogger
  });
  activeSocket = sock;

  // Keep IDs returned by Baileys so echoed bot messages are never parsed as commands.
  const originalSendMessage = sock.sendMessage.bind(sock);
  sock.sendMessage = async (...args) => {
    const result = await originalSendMessage(...args);
    rememberOutboundMessage(result?.key?.remoteJid || args[0], result?.key?.id);
    return result;
  };

  let pairingRequested = false;
  let pairingFailed = false;
  let latestQr = null;

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async update => {
    const { connection, lastDisconnect, qr } = update;
    if (connection) logger.info({ connection }, 'WhatsApp connection state');

    if (qr) {
      latestQr = qr;
      if (config.whatsappAuthMode === 'qr' || pairingFailed) showQr(qr);
    }

    if (
      config.whatsappAuthMode === 'pairing' &&
      !state.creds.registered &&
      !pairingRequested &&
      (connection === 'connecting' || Boolean(qr))
    ) {
      pairingRequested = true;
      try {
        await delay(1200);
        if (sock !== activeSocket) return;
        const code = await sock.requestPairingCode(config.pairingNumber);
        logger.info({ pairingCode: formatPairingCode(code) }, 'WhatsApp pairing code');
      } catch (error) {
        pairingFailed = true;
        logger.error({ err: error, pairingNumberLastFour: config.pairingNumber.slice(-4) }, 'Pairing-code request failed');
        if (latestQr) showQr(latestQr);
      }
    }

    if (connection === 'open') {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      logger.info({ account: sock.user?.id?.split('@')[0]?.split(':')[0], authMode: config.whatsappAuthMode }, `${config.botName} connected`);
    }

    if (connection === 'close') {
      if (sock !== activeSocket) return;
      const details = disconnectDetails(lastDisconnect?.error);
      const loggedOut = details.statusCode === DisconnectReason.loggedOut;
      logger.warn({ ...details, shouldReconnect: !loggedOut }, 'WhatsApp connection closed');
      if (loggedOut) {
        activeSocket = null;
        logger.error({ sessionDir: config.sessionDir }, 'WhatsApp session rejected; automatic reconnect disabled');
        return;
      }
      scheduleReconnect(details.statusCode === DisconnectReason.restartRequired ? 750 : 3000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    // "append" is important for commands sent by the linked account itself.
    if (!['notify', 'append'].includes(type)) return;
    for (const message of messages) {
      const messageId = message?.key?.id;
      const chatId = message?.key?.remoteJid;
      const outboundKey = chatId && messageId ? String(chatId) + ':' + String(messageId) : null;
      if (outboundKey && outboundMessageIds.has(outboundKey)) {
        outboundMessageIds.delete(outboundKey);
        rememberMessage(messageId);
        logger.debug({ chatId, messageId }, 'Bot-originated message echo ignored');
        continue;
      }
      if (rememberMessage(messageId)) continue;
      try {
        await handleMessage({ sock, message, plugins });
      } catch (error) {
        logger.error({ err: error }, 'Message handler error');
      }
    }
  });

  logger.info({
    sessionRegistered: state.creds.registered,
    authMode: config.whatsappAuthMode,
    pairingNumberLastFour: config.pairingNumber.slice(-4)
  }, 'WhatsApp socket initialized; waiting for connection');
  return sock;
}
