import { mkdir, readFile, rename, writeFile, chmod, copyFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { publishImage, publishReel } from './instagram.js';
import { logger } from './logger.js';

const ROOT = path.resolve('./data/queue');
const STATE = path.join(ROOT, 'jobs.json');
const MEDIA = path.join(ROOT, 'media');
const MAX_JOBS = 100;
const MAX_ATTEMPTS = 3;
let jobs = [];
let initialized = false;
let running = false;
let timer = null;
let persistQueue = Promise.resolve();

async function ensureStore() {
  await mkdir(MEDIA, { recursive: true, mode: 0o700 });
  try {
    const parsed = JSON.parse(await readFile(STATE, 'utf8'));
    if (!Array.isArray(parsed)) throw new Error('Queue state must be an array.');
    jobs = parsed;
    let recovered = false;
    for (const job of jobs) {
      if (job.status === 'publishing') {
        job.status = 'failed';
        job.lastError = 'Process stopped while this job was publishing. Verify the Instagram profile before retrying to avoid duplicate posts.';
        job.interruptedAt = new Date().toISOString();
        recovered = true;
      }
    }
    if (recovered) await save();
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Cannot read publishing queue: ' + error.message);
    jobs = [];
    await save();
  }
  initialized = true;
}

async function save() {
  const operation = persistQueue.then(async () => {
    await mkdir(ROOT, { recursive: true, mode: 0o700 });
    const temp = STATE + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, JSON.stringify(jobs, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await rename(temp, STATE);
      await chmod(STATE, 0o600).catch(() => {});
    } catch (error) {
      await unlink(temp).catch(() => {});
      throw error;
    }
  });
  persistQueue = operation.catch(() => {});
  return operation;
}

function requireReady() {
  if (!initialized) throw new Error('Publishing scheduler has not initialized.');
}

export async function enqueuePost({ sourcePath, type, caption, scheduledAt, sourceId = null }) {
  requireReady();
  const when = new Date(scheduledAt);
  if (!Number.isFinite(when.getTime())) throw new Error('Invalid schedule date. Use ISO-8601 with timezone, e.g. 2026-12-10T09:00:00+07:00.');
  if (when.getTime() < Date.now() + 60_000) throw new Error('Schedule must be at least 1 minute in the future.');
  if (!['image', 'reel'].includes(type)) throw new Error('Post type must be image or reel.');
  if (sourceId && jobs.some(job => job.sourceId === String(sourceId))) {
    throw new Error('This source ID already exists in the publishing checkpoint: ' + String(sourceId));
  }
  if (jobs.filter(job => ['queued', 'retrying', 'publishing'].includes(job.status)).length >= MAX_JOBS) {
    throw new Error('Queue capacity reached (' + MAX_JOBS + ' active jobs).');
  }
  if (type === 'reel' && path.extname(sourcePath).toLowerCase() !== '.mp4') throw new Error('Scheduled Reels require an MP4 file.');
  if (type === 'image' && !['.jpg', '.jpeg', '.png', '.webp', '.heic'].includes(path.extname(sourcePath).toLowerCase())) {
    throw new Error('Unsupported scheduled image format.');
  }

  const id = randomUUID().slice(0, 8);
  const extension = path.extname(sourcePath).toLowerCase();
  const mediaPath = path.join(MEDIA, id + extension);
  await copyFile(sourcePath, mediaPath);
  await chmod(mediaPath, 0o600).catch(() => {});
  const job = {
    id, type, caption: String(caption || '').slice(0, 2200),
    sourceId: sourceId ? String(sourceId) : null,
    mediaPath, scheduledAt: when.toISOString(), status: 'queued',
    attempts: 0, createdAt: new Date().toISOString(), lastError: null
  };
  jobs.push(job);
  try { await save(); } catch (error) { await unlink(mediaPath).catch(() => {}); jobs = jobs.filter(item => item.id !== id); throw error; }
  return { ...job, mediaPath: undefined };
}

export function listPosts() {
  requireReady();
  return jobs.map(({ mediaPath, ...job }) => job).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}

export async function cancelPost(id) {
  requireReady();
  const job = jobs.find(item => item.id === id);
  if (!job) throw new Error('Queue job not found: ' + id);
  if (job.status === 'publishing' || job.status === 'published') throw new Error('Cannot cancel a publishing or published job.');
  job.status = 'cancelled';
  await unlink(job.mediaPath).catch(() => {});
  await save();
  return { ...job, mediaPath: undefined };
}

export async function retryPost(id) {
  requireReady();
  const job = jobs.find(item => item.id === id);
  if (!job) throw new Error('Queue job not found: ' + id);
  if (job.status !== 'failed') throw new Error('Only failed jobs can be retried. Cancelled jobs have had their media removed.');
  if (!job.mediaPath || !(await import('node:fs/promises')).stat(job.mediaPath).then(() => true).catch(() => false)) {
    throw new Error('Queued media is missing; upload the media again.');
  }
  job.status = 'queued';
  job.attempts = 0;
  job.lastError = null;
  job.scheduledAt = new Date(Date.now() + 60_000).toISOString();
  await save();
  return { ...job, mediaPath: undefined };
}

async function processDueJobs() {
  if (running || !initialized) return;
  running = true;
  try {
    const now = Date.now();
    const due = jobs.find(job => job.status === 'queued' && Date.parse(job.scheduledAt) <= now);
    if (!due) return;
    due.status = 'publishing';
    due.attempts += 1;
    await save();
    try {
      const result = due.type === 'reel'
        ? await publishReel({ filePath: due.mediaPath, caption: due.caption })
        : await publishImage({ filePath: due.mediaPath, caption: due.caption });
      due.status = 'published';
      due.publishedAt = new Date().toISOString();
      due.mediaId = result.media_id;
      due.url = result.url || null;
      due.lastError = null;
      await unlink(due.mediaPath).catch(() => {});
      logger.info({ jobId: due.id, type: due.type, url: due.url }, 'Scheduled Instagram post published');
    } catch (error) {
      due.lastError = String(error.message || error).slice(0, 500);
      if (due.attempts >= MAX_ATTEMPTS) {
        due.status = 'failed';
        logger.error({ jobId: due.id, attempts: due.attempts, err: error }, 'Scheduled Instagram post permanently failed');
      } else {
        due.status = 'queued';
        due.scheduledAt = new Date(Date.now() + Math.min(60, 5 * 2 ** (due.attempts - 1)) * 60_000).toISOString();
        logger.warn({ jobId: due.id, attempts: due.attempts, retryAt: due.scheduledAt, err: error }, 'Scheduled Instagram post will retry');
      }
    }
    await save();
  } catch (error) {
    logger.error({ err: error }, 'Publishing scheduler cycle failed');
  } finally {
    running = false;
  }
}

export async function startScheduler() {
  if (!initialized) await ensureStore();
  if (timer) return;
  logger.info({ pending: jobs.filter(job => job.status === 'queued').length }, 'Instagram autopilot scheduler ready');
  timer = setInterval(processDueJobs, 15_000);
  timer.unref?.();
  await processDueJobs();
}

export async function stopScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
