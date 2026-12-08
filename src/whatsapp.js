import makeWASocket, {
  Browsers,
  DisconnectReason,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { loadPlugins } from './lib/plugin-loader.js';
import { handleMessage } from './handlers/message.js';

let reconnecting = false;
let pairingCodeRequested = false;

function getDisconnectDetails(error) {
  return {
    statusCode: error?.output?.statusCode ?? error?.statusCode,
    message: error?.message,
    data: error?.data,
    output: error?.output
  };
}

export async function startWhatsApp() {
  const plugins = await loadPlugins('./plugins');
  logger.info({ pluginCommands: [...plugins.keys()] }, 'WhatsApp plugins ready');

  const { state, saveCreds } = await useMultiFileAuthState(config.sessionDir);
  const sock = makeWASocket({
    auth: state,
    // Advertise a Chrome web-browser client, not a Desktop/Postman identity.
    // This keeps the connection on WEB_BROWSER and avoids Desktop sub-platform
    // combinations reported to fail before QR/pairing on recent WhatsApp changes.
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    logger
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async update => {
    const { connection, lastDisconnect, qr } = update;

    if (connection) {
      logger.info({ connection }, 'WhatsApp connection state changed');
    }

    // Baileys emits the qr field even when pairing-code authentication is used.
    // Wait for this event: the socket is ready to accept requestPairingCode().
    if (
      qr &&
      !state.creds.registered &&
      config.pairingNumber &&
      !pairingCodeRequested
    ) {
      pairingCodeRequested = true;

      try {
        const code = await sock.requestPairingCode(config.pairingNumber);
        logger.info(
          { pairingCode: code },
          'Enter this code in WhatsApp: Linked devices > Link a device > Link with phone number instead'
        );
      } catch (error) {
        pairingCodeRequested = false;
        logger.error({ err: error }, 'Could not request WhatsApp pairing code');
      }
    }

    if (connection === 'open') {
      reconnecting = false;
      pairingCodeRequested = false;
      logger.info({ user: sock.user?.id }, `${config.botName} connected`);
    }

    if (connection === 'close') {
      const details = getDisconnectDetails(lastDisconnect?.error);
      const statusCode = details.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;

      logger.warn({
        ...details,
        shouldReconnect: !loggedOut
      }, 'WhatsApp connection closed');

      if (loggedOut) {
        pairingCodeRequested = false;
        logger.error(
          {
            sessionDir: config.sessionDir,
            recovery: 'Back up and move the local session directory, then run npm start to request a fresh pairing code.'
          },
          'WhatsApp rejected the saved session; automatic reconnect is disabled'
        );
        return;
      }

      if (!reconnecting) {
        reconnecting = true;
        setTimeout(() => {
          pairingCodeRequested = false;
          startWhatsApp().catch(error => {
            reconnecting = false;
            logger.error({ err: error }, 'Reconnect failed');
          });
        }, statusCode === DisconnectReason.restartRequired ? 500 : 3000);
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

  logger.info(
    {
      sessionDir: config.sessionDir,
      sessionRegistered: state.creds.registered
    },
    'WhatsApp socket initialized; waiting for connection event'
  );

  return sock;
}
