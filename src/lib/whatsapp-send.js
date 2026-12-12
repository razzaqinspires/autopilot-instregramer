/**
 * Send a WhatsApp message only when the Baileys socket is ready.
 * Connection-close races are treated as a skipped reply, not a second handler failure.
 */
export function isWhatsAppConnectionClosed(error) {
  const statusCode = error?.output?.statusCode ?? error?.statusCode ?? null;
  if (Number(statusCode) === 428) return true;
  return /connection closed/i.test(String(error?.message || ""));
}

export async function sendWhatsAppMessage(
  sock,
  jid,
  content,
  options,
  onConnectionClosed
) {
  try {
    if (typeof sock?.waitForSocketOpen === "function") {
      await sock.waitForSocketOpen();
    }
    return await sock.sendMessage(jid, content, options);
  } catch (error) {
    if (!isWhatsAppConnectionClosed(error)) throw error;
    if (typeof onConnectionClosed === "function") {
      onConnectionClosed(error);
    }
    return null;
  }
}
