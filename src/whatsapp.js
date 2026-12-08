import makeWASocket, {
  Browsers,
  DisconnectReason,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { loadPlugins } from './lib/plugin-loader.js';
import { handleMessage } from './handlers/message.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let reconnecting = false;

export async function startWhatsApp() {
  const plugins = await loadPlugins('./plugins');
  const { state, saveCreds } = await useMultiFileAuthState(config.sessionDir);

  const sock = makeWASocket({
    auth: state,
    browser: Browsers.ubuntu(config.botName),
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    syncFullHistory: false,
    logger
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async update => {
    const { connection, lastDisconnect } = update;
    if (connection === 'connecting' && !sock.authState.creds.registered && config.pairingNumber) {
      try {
        await delay(1200);
        const code = await sock.requestPairingCode(config.pairingNumber);
        logger.info({ pairingCode: code }, 'Enter this code in WhatsApp Linked devices');
      } catch (error) {
        logger.error({ err: error }, 'Could not request WhatsApp pairing code');
      }
    }

    if (connection === 'open') {
      reconnecting = false;
      logger.info({ user: sock.user?.id }, `${config.botName} connected`);
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error instanceof Boom
        ? lastDisconnect.error.output?.statusCode
        : lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      logger.warn({ statusCode, shouldReconnect }, 'WhatsApp connection closed');
      if (shouldReconnect && !reconnecting) {
        reconnecting = true;
        setTimeout(() => startWhatsApp().catch(error => logger.error({ err: error }, 'Reconnect failed')), 3000);
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const message of messages) {
      try {
        await handleMessage({ sock, message, plugins });
      } catch (error) {
        logger.error({ err: error }, 'Message handler error');
      }
    }
  });

  return sock;
}
