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
let pairingCodeRequested = false;

export async function startWhatsApp() {
  const plugins = await loadPlugins('./plugins');
  logger.info({ pluginCommands: [...plugins.keys()] }, 'WhatsApp plugins ready');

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

    if (connection) {
      logger.info({ connection }, 'WhatsApp connection state changed');
    }

    // The auth state is the object returned by useMultiFileAuthState().
    // It is not exposed as sock.authState by Baileys.
    if (
      connection === 'connecting'
      && !state.creds.registered
      && config.pairingNumber
      && !pairingCodeRequested
    ) {
      pairingCodeRequested = true;
      try {
        await delay(1200);
        const code = await sock.requestPairingCode(config.pairingNumber);
        logger.info({ pairingCode: code }, 'Enter this code in WhatsApp Linked devices');
      } catch (error) {
        pairingCodeRequested = false;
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
        setTimeout(() => {
          pairingCodeRequested = false;
          startWhatsApp().catch(error => {
            reconnecting = false;
            logger.error({ err: error }, 'Reconnect failed');
          });
        }, 3000);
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

  logger.info('WhatsApp socket initialized; waiting for connection event');
  return sock;
}
