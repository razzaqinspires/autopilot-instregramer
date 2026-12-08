import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { config } from '../config.js';

export async function downloadWhatsAppMedia(sock, message) {
  const media = message.message?.imageMessage || message.message?.videoMessage;
  if (!media) throw new Error('Attach an image or video, or reply to a media message.');
  const mime = media.mimetype || '';
  const isVideo = mime.startsWith('video/');
  const isImage = mime.startsWith('image/');
  if (!isVideo && !isImage) throw new Error(`Unsupported media type: ${mime || 'unknown'}`);
  const buffer = await downloadMediaMessage(message, 'buffer', {}, {
    reuploadRequest: sock.updateMediaMessage
  });
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('Could not download the WhatsApp media.');
  if (buffer.length > config.maxMediaBytes) {
    throw new Error(`Media exceeds the configured limit of ${Math.round(config.maxMediaBytes / 1024 / 1024)} MB.`);
  }
  const extension = isVideo ? 'mp4' : (mime.includes('png') ? 'png' : 'jpg');
  const directory = path.join(tmpdir(), 'autopilot-instagram');
  await mkdir(directory, { recursive: true });
  const filePath = path.join(directory, `${randomUUID()}.${extension}`);
  await writeFile(filePath, buffer, { mode: 0o600 });
  return { filePath, isVideo, mime, cleanup: () => unlink(filePath).catch(() => {}) };
}
