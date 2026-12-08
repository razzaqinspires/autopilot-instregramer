import { config } from '../config.js';

export function unwrapMessage(message = {}) {
  let current = message;
  for (let i = 0; i < 6; i++) {
    const next = current?.ephemeralMessage?.message
      || current?.viewOnceMessage?.message
      || current?.viewOnceMessageV2?.message
      || current?.documentWithCaptionMessage?.message;
    if (!next) break;
    current = next;
  }
  return current || {};
}

export function getText(message) {
  const content = unwrapMessage(message.message);
  return content.conversation
    || content.extendedTextMessage?.text
    || content.imageMessage?.caption
    || content.videoMessage?.caption
    || content.documentMessage?.caption
    || '';
}

export function parseCommand(text) {
  const trimmed = String(text || '').trim();
  const prefix = config.prefixes.find(item => trimmed.startsWith(item));
  if (!prefix) return null;
  const parts = trimmed.slice(prefix.length).trim().split(/\s+/);
  const command = (parts.shift() || '').toLowerCase();
  if (!command) return null;
  return { prefix, command, args: parts, rawArgs: trimmed.slice(prefix.length + command.length).trim() };
}

export function getMediaMessage(message) {
  const current = unwrapMessage(message.message);
  if (current.imageMessage || current.videoMessage) return message;
  const quoted = current.extendedTextMessage?.contextInfo?.quotedMessage;
  if (quoted?.imageMessage || quoted?.videoMessage) {
    return { key: message.key, message: quoted };
  }
  return null;
}
