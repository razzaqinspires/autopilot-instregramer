function normalizeJid(value) {
  return typeof value === 'string'
    ? value.toLowerCase().replace(/:\d+(?=@)/, '')
    : '';
}

function phoneFromJid(value) {
  const jid = normalizeJid(value);
  if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@c.us') && !jid.endsWith('@hosted')) {
    return null;
  }
  return jid.slice(0, jid.indexOf('@')).replace(/\D/g, '') || null;
}

/**
 * A self-bot receives the owner's own "message yourself" commands with
 * key.fromMe=true. Only accept those when the destination is the linked (pairing) account's
 * own PN/LID chat; commands sent to other chats remain ignored.
 */
export function isOwnerSelfChat({ sock, jid, ownerNumber }) {
  if (!jid || !ownerNumber || jid.endsWith('@g.us') || jid === 'status@broadcast') {
    return false;
  }

  const accountPhone = phoneFromJid(sock?.user?.id);
  if (accountPhone && accountPhone !== ownerNumber) return false;

  const accountJids = [
    sock?.user?.id,
    sock?.user?.lid,
    `${ownerNumber}@s.whatsapp.net`,
    `${ownerNumber}@c.us`
  ].filter(Boolean);

  const normalizedTarget = normalizeJid(jid);
  if (accountJids.some(value => normalizeJid(value) === normalizedTarget)) return true;

  return phoneFromJid(jid) === ownerNumber;
}

/**
 * The owner control command is a recovery path: it remains executable while
 * ordinary self-chat command processing is disabled.
 */
export function isSelfAccessCommandAllowed(enabled, command) {
  if (enabled) return true;
  return ['selfaccess', 'self-access'].includes(String(command || '').toLowerCase());
}
