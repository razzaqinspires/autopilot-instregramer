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
  if (!trimmed) return null;

  // Special owner operators are routed through the regular authorization middleware.
  if (trimmed.startsWith('=>')) {
    const rawArgs = trimmed.slice(2).trim();
    return { prefix: '=>', command: 'owner-eval', args: rawArgs ? rawArgs.split(/\\s+/) : [], rawArgs };
  }
  if (trimmed.startsWith('$')) {
    const rawArgs = trimmed.slice(1).trim();
    return { prefix: '$', command: 'owner-exec', args: rawArgs ? rawArgs.split(/\\s+/) : [], rawArgs };
  }

  const prefix = config.prefixes.find(item => trimmed.startsWith(item));
  if (!prefix) return null;
  const parts = trimmed.slice(prefix.length).trim().split(/\\s+/);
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
