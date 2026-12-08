import { mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { v2 as cloudinary } from 'cloudinary';
import { config } from '../config.js';

export async function downloadWhatsAppMedia(sock, message) {
  const media = message.message?.imageMessage || message.message?.videoMessage;
  if (!media) throw new Error('Attach an image or video, or reply to a media message.');
  const mime = media.mimetype || '';
  const isVideo = mime.startsWith('video/');
  const isImage = mime.startsWith('image/');
  if (!isVideo && !isImage) throw new Error(`Unsupported media type: ${mime || 'unknown'}`);

  const buffer = await downloadMediaMessage(message, 'buffer', {}, {
    logger: undefined,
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
  const { writeFile } = await import('node:fs/promises');
  await writeFile(filePath, buffer, { mode: 0o600 });
  return { filePath, isVideo, mime, cleanup: () => unlink(filePath).catch(() => {}) };
}

export async function uploadPublicMedia(filePath, isVideo) {
  const c = config.cloudinary;
  if (!c.cloudName || !c.apiKey || !c.apiSecret) {
    throw new Error('Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.');
  }
  cloudinary.config({
    cloud_name: c.cloudName,
    api_key: c.apiKey,
    api_secret: c.apiSecret,
    secure: true
  });
  const result = await cloudinary.uploader.upload(filePath, {
    folder: c.folder,
    resource_type: isVideo ? 'video' : 'image',
    type: 'upload'
  });
  if (!result.secure_url) throw new Error('Cloudinary did not return a public HTTPS URL.');
  return result.secure_url;
}
