const PHONE_SUFFIXES = ['@s.whatsapp.net', '@c.us', '@hosted'];

export function normalizeIdentityJid(value) {
  return typeof value === 'string'
    ? value.toLowerCase().replace(/:\\d+(?=@)/, '')
    : '';
}

export function phoneNumberFromIdentityJid(value) {
  const jid = normalizeIdentityJid(value);
  if (!PHONE_SUFFIXES.some(suffix => jid.endsWith(suffix))) return null;
  return jid.slice(0, jid.indexOf('@')).replace(/\\D/g, '') || null;
}

/**
 * For outgoing private messages, remoteJid identifies the recipient, not the
 * author. The author is the linked account itself. For incoming messages,
 * prefer a direct phone-number remoteJid before optional alternate fields.
 */
export function resolvePrivateSenderPhone(key = {}, accountJid = '') {
  if (key.fromMe) return phoneNumberFromIdentityJid(accountJid);
  const direct = phoneNumberFromIdentityJid(key.remoteJid);
  if (direct) return direct;
  for (const candidate of [key.remoteJidPn, key.remoteJidAlt, key.senderPn]) {
    const number = phoneNumberFromIdentityJid(candidate);
    if (number) return number;
  }
  return null;
}
