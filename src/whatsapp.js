import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { loadPlugins } from './lib/plugin-loader.js';
import { handleMessage } from './handlers/message.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let activeSocket = null;
let reconnectTimer = null;

function disconnectDetails(error) {
  return {
    statusCode: error?.output?.statusCode ?? error?.statusCode ?? null,
    message: error?.message || 'Unknown connection error',
    data: error?.data,
    output: error?.output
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
    { pluginCount: new Set(plugins.values()).size, commandCount: plugins.size, commands: [...plugins.keys()] },
    'WhatsApp plugins ready'
  );

  const { state, saveCreds } = await useMultiFileAuthState(config.sessionDir);
  const sock = makeWASocket({
    auth: state,
    // Use Baileys' current default browser identity. Custom desktop identities
    // are unnecessary for this linked-device uploader.
    markOnlineOnConnect: false,
    syncFullHistory: false,
    logger
  });
  activeSocket = sock;

  let pairingRequested = false;
  let pairingFailed = false;
  let latestQr = null;

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async update => {
    const { connection, lastDisconnect, qr } = update;

    if (connection) {
      logger.info({ connection }, 'WhatsApp connection state changed');
    }

    if (qr) {
      latestQr = qr;
      if (config.whatsappAuthMode === 'qr' || pairingFailed) {
        showQr(qr);
      }
    }

    // Baileys documents both the "connecting" state and the QR update as
    // valid points to request a phone-number pairing code. Do not wait only
    // for a QR event: some connection paths do not emit it as expected.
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
        logger.info(
          { pairingCode: formatPairingCode(code) },
          'Enter this code in WhatsApp → Linked devices → Link a device → Link with phone number instead'
        );
      } catch (error) {
        pairingFailed = true;
        logger.error(
          { err: error, pairingNumberLastFour: config.pairingNumber.slice(-4) },
          'Pairing-code request failed; QR authentication is available as a fallback'
        );
        if (latestQr) showQr(latestQr);
      }
    }

    if (connection === 'open') {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      logger.info(
        { user: sock.user?.id, authMode: config.whatsappAuthMode },
        `${config.botName} connected to WhatsApp`
      );
    }

    if (connection === 'close') {
      // Ignore late close events from a socket that has already been replaced.
      if (sock !== activeSocket) return;

      const details = disconnectDetails(lastDisconnect?.error);
      const loggedOut = details.statusCode === DisconnectReason.loggedOut;
      logger.warn(
        { ...details, shouldReconnect: !loggedOut },
        'WhatsApp connection closed'
      );

      if (loggedOut) {
        activeSocket = null;
        logger.error(
          {
            sessionDir: config.sessionDir,
            recovery: 'Stop the bot, move the session directory to a backup name, then run npm start for a fresh pairing.'
          },
          'WhatsApp rejected the saved authentication state; automatic reconnect is disabled'
        );
        return;
      }

      const waitMs = details.statusCode === DisconnectReason.restartRequired ? 750 : 3000;
      scheduleReconnect(waitMs);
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
      sessionRegistered: state.creds.registered,
      authMode: config.whatsappAuthMode,
      pairingNumberLastFour: config.pairingNumber.slice(-4)
    },
    'WhatsApp socket initialized; waiting for connection events'
  );

  return sock;
}
