import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { config } from '../config.js';
import { unwrapMessage } from './message.js';

export async function downloadWhatsAppMedia(sock, message) {
  const content = unwrapMessage(message.message);
  const media = content.imageMessage || content.videoMessage;
  if (!media) throw new Error('Attach an image or video, or reply to a media message.');

  const mime = String(media.mimetype || '').toLowerCase();
  const isVideo = mime.startsWith('video/');
  const isImage = mime.startsWith('image/');
  if (!isVideo && !isImage) {
    throw new Error('Unsupported media type: ' + (mime || 'unknown'));
  }

  const buffer = await downloadMediaMessage(message, 'buffer', {}, {
    reuploadRequest: sock.updateMediaMessage
  });

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Could not download the WhatsApp media.');
  }
  if (buffer.length > config.maxMediaBytes) {
    throw new Error(
      'Media exceeds the configured limit of ' +
      Math.round(config.maxMediaBytes / 1024 / 1024) + ' MB.'
    );
  }

  let extension = 'bin';
  if (isVideo) {
    extension = mime.includes('mp4') ? 'mp4' : 'video';
  } else if (mime.includes('png')) {
    extension = 'png';
  } else if (mime.includes('jpeg') || mime.includes('jpg')) {
    extension = 'jpg';
  } else if (mime.includes('webp')) {
    extension = 'webp';
  } else if (mime.includes('heic')) {
    extension = 'heic';
  }

  const directory = path.join(tmpdir(), 'autopilot-instagram');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const filePath = path.join(directory, randomUUID() + '.' + extension);
  await writeFile(filePath, buffer, { mode: 0o600 });

  return {
    filePath,
    isVideo,
    mime,
    cleanup: () => unlink(filePath).catch(() => {})
  };
}
