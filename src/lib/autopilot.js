import { mkdir, readFile, readdir, rename, writeFile, chmod, stat } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { enqueuePost, listPosts } from './scheduler.js';
import { renderWatermarkedVideo } from './video-editor.js';
import { logger } from './logger.js';

const ROOT = path.resolve('./data/autopilot');
const INBOX = path.join(ROOT, 'inbox');
const OUTPUT = path.join(ROOT, 'processed');
const STATE_FILE = path.join(ROOT, 'config.json');
const SCAN_INTERVAL_MS = 120_000;
const MAX_DAILY_POSTS = 3;
const DEFAULTS = Object.freeze({
  schemaVersion: 1,
  enabled: false,
  hashtags: [],
  slots: ['09:00', '12:00', '17:00'],
  timezone: 'Asia/Jakarta',
  maxDailyPosts: MAX_DAILY_POSTS,
  immediateFirst: true,
  firstImmediatePending: true,
  watermarkUsername: (process.env.AUTOPILOT_WATERMARK_USERNAME || '').replace(/^@/, '').trim(),
  fontFile: process.env.AUTOPILOT_FONT_FILE || '',
  seenSourceIds: [],
  lastScanAt: null,
  updatedAt: null
});

let state = { ...DEFAULTS };
let initialized = false;
let timer = null;
let scanning = false;
let writeChain = Promise.resolve();

function validateState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== 1) {
    throw new Error('Invalid autopilot config schema. Back up data/autopilot/config.json before editing.');
  }
  const slots = Array.isArray(value.slots) ? value.slots : DEFAULTS.slots;
  for (const slot of slots) {
    if (typeof slot !== 'string' || !/^([01]\\d|2[0-3]):[0-5]\\d$/.test(slot)) {
      throw new Error('Autopilot slots must use HH:MM 24-hour format.');
    }
  }
  const timezone = typeof value.timezone === 'string' ? value.timezone : DEFAULTS.timezone;
  new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
  return {
    ...DEFAULTS,
    ...value,
    hashtags: [...new Set((Array.isArray(value.hashtags) ? value.hashtags : []).map(tag => String(tag).replace(/^#/, '').toLowerCase()).filter(Boolean))],
    slots: [...new Set(slots)].sort(),
    timezone,
    maxDailyPosts: MAX_DAILY_POSTS,
    seenSourceIds: Array.isArray(value.seenSourceIds) ? value.seenSourceIds.map(String) : []
  };
}

async function persist() {
  const snapshot = JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2) + '\n';
  const operation = writeChain.then(async () => {
    await mkdir(ROOT, { recursive: true, mode: 0o700 });
    const temp = STATE_FILE + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, snapshot, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await rename(temp, STATE_FILE);
      await chmod(STATE_FILE, 0o600).catch(() => {});
    } catch (error) {
      const fs = await import('node:fs/promises');
      await fs.unlink(temp).catch(() => {});
      throw error;
    }
  });
  writeChain = operation.catch(() => {});
  await operation;
}

async function initialize() {
  if (initialized) return;
  await mkdir(INBOX, { recursive: true, mode: 0o700 });
  await mkdir(OUTPUT, { recursive: true, mode: 0o700 });
  try {
    state = validateState(JSON.parse(await readFile(STATE_FILE, 'utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Cannot load autopilot config: ' + error.message);
    state = { ...DEFAULTS, updatedAt: new Date().toISOString() };
    await persist();
  }
  initialized = true;
}

function localParts(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return { year: Number(value.year), month: Number(value.month), day: Number(value.day), hour: Number(value.hour), minute: Number(value.minute) };
}

function dateKey(date, timezone) {
  const p = localParts(date, timezone);
  return [p.year, String(p.month).padStart(2, '0'), String(p.day).padStart(2, '0')].join('-');
}

function zonedTimeToUtc(year, month, day, hour, minute, timezone) {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  for (let i = 0; i < 3; i += 1) {
    const p = localParts(new Date(guess), timezone);
    const represented = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    guess += target - represented;
  }
  return new Date(guess);
}

function shiftDate(year, month, day, amount) {
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function activeJobsForDate(jobs, key, timezone) {
  return jobs.filter(job => ['queued', 'publishing', 'published'].includes(job.status) &&
    dateKey(new Date(job.status === 'published' && job.publishedAt ? job.publishedAt : job.scheduledAt), timezone) === key);
}

function nextSlot(now, jobs) {
  const today = localParts(now, state.timezone);
  for (let dayOffset = 0; dayOffset < 45; dayOffset += 1) {
    const day = shiftDate(today.year, today.month, today.day, dayOffset);
    const key = [day.year, String(day.month).padStart(2, '0'), String(day.day).padStart(2, '0')].join('-');
    const daily = activeJobsForDate(jobs, key, state.timezone);
    if (daily.length >= state.maxDailyPosts) continue;
    for (const slot of state.slots) {
      const [hour, minute] = slot.split(':').map(Number);
      const candidate = zonedTimeToUtc(day.year, day.month, day.day, hour, minute, state.timezone);
      if (candidate.getTime() < now.getTime() + 60_000) continue;
      if (daily.some(job => Math.abs(Date.parse(job.scheduledAt) - candidate.getTime()) < 60_000)) continue;
      return candidate;
    }
  }
  throw new Error('No available autopilot slot found in the next 45 days.');
}

function matchesLockedHashtags(tags) {
  if (!state.hashtags.length) return false;
  const normalized = new Set((Array.isArray(tags) ? tags : []).map(tag => String(tag).replace(/^#/, '').toLowerCase()));
  return state.hashtags.some(tag => normalized.has(tag));
}

async function readCandidate(mediaFile) {
  if (path.extname(mediaFile).toLowerCase() !== '.mp4') return null;
  const sidecar = mediaFile.slice(0, -4) + '.json';
  let metadata;
  try { metadata = JSON.parse(await readFile(sidecar, 'utf8')); } catch { return null; }
  const sourceId = String(metadata.sourceId || '').trim();
  if (!sourceId) return null;
  if (!['owned', 'licensed'].includes(metadata.rights)) return null;
  if (metadata.rights === 'licensed' && !String(metadata.licenseProof || '').trim()) return null;
  if (!matchesLockedHashtags(metadata.hashtags)) return null;
  const details = await stat(mediaFile);
  return { mediaFile, metadata, sourceId, mtimeMs: details.mtimeMs };
}

async function scheduleCandidate(candidate) {
  const jobs = listPosts();
  const existing = jobs.find(job => job.sourceId === candidate.sourceId);
  if (existing || state.seenSourceIds.includes(candidate.sourceId)) return null;

  const day = dateKey(new Date(), state.timezone);
  const todays = activeJobsForDate(jobs, day, state.timezone);
  const immediate = state.immediateFirst && state.firstImmediatePending && todays.length < state.maxDailyPosts;
  const scheduledAt = immediate
    ? new Date(Date.now() + 65_000)
    : nextSlot(new Date(), jobs);

  const outputPath = path.join(OUTPUT, randomUUID() + '.mp4');
  await renderWatermarkedVideo({
    inputPath: candidate.mediaFile,
    outputPath,
    username: state.watermarkUsername,
    fontFile: state.fontFile
  });

  try {
    const job = await enqueuePost({
      sourcePath: outputPath,
      type: 'reel',
      caption: String(candidate.metadata.caption || '').slice(0, 2200),
      scheduledAt: scheduledAt.toISOString(),
      sourceId: candidate.sourceId
    });
    state.seenSourceIds.push(candidate.sourceId);
    if (immediate) state.firstImmediatePending = false;
    await persist();
    logger.info({ sourceId: candidate.sourceId, jobId: job.id, scheduledAt: job.scheduledAt, immediate }, 'Autopilot candidate queued');
    return job;
  } finally {
    const fs = await import('node:fs/promises');
    await fs.unlink(outputPath).catch(() => {});
  }
}

export async function scanAutopilotInbox() {
  await initialize();
  if (scanning || !state.enabled) return { scanned: 0, queued: 0 };
  scanning = true;
  let queued = 0;
  let scanned = 0;
  try {
    if (!state.hashtags.length) throw new Error('Set locked hashtags with .igauto tags before enabling autopilot.');
    if (!state.watermarkUsername) throw new Error('Set AUTOPILOT_WATERMARK_USERNAME in .env before enabling autopilot.');
    const entries = await readdir(INBOX, { withFileTypes: true });
    const files = entries.filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.mp4')).map(entry => path.join(INBOX, entry.name));
    const candidates = (await Promise.all(files.map(readCandidate))).filter(Boolean).sort((a, b) => b.mtimeMs - a.mtimeMs);
    scanned = files.length;
    for (const candidate of candidates) {
      const job = await scheduleCandidate(candidate);
      if (job) queued += 1;
    }
    state.lastScanAt = new Date().toISOString();
    await persist();
    return { scanned, queued };
  } finally {
    scanning = false;
  }
}

export async function setAutopilotEnabled(enabled) {
  await initialize();
  state.enabled = Boolean(enabled);
  await persist();
  if (state.enabled) return scanAutopilotInbox();
  return { scanned: 0, queued: 0 };
}

export async function setAutopilotHashtags(value) {
  await initialize();
  const tags = String(value || '').split(/[\\s,]+/).map(tag => tag.replace(/^#/, '').toLowerCase()).filter(Boolean);
  if (!tags.length) throw new Error('Provide at least one hashtag, e.g. .igauto tags #robotics #ai.');
  if (tags.some(tag => !/^[a-z0-9_]{2,64}$/.test(tag))) throw new Error('Hashtags may contain letters, numbers and underscores only.');
  state.hashtags = [...new Set(tags)].slice(0, 30);
  await persist();
  return getAutopilotStatus();
}

export async function getAutopilotStatus() {
  await initialize();
  const jobs = listPosts();
  return {
    enabled: state.enabled,
    hashtags: [...state.hashtags],
    slots: [...state.slots],
    timezone: state.timezone,
    maxDailyPosts: state.maxDailyPosts,
    watermarkUsername: state.watermarkUsername,
    firstImmediatePending: state.firstImmediatePending,
    seenCount: state.seenSourceIds.length,
    queuedCount: jobs.filter(job => job.status === 'queued').length,
    lastScanAt: state.lastScanAt,
    inboxPath: INBOX
  };
}

export async function startAutopilot() {
  await initialize();
  if (timer) return;
  if (state.enabled) {
    try { await scanAutopilotInbox(); }
    catch (error) { logger.error({ err: error }, 'Autopilot startup scan failed'); }
  }
  timer = setInterval(async () => {
    if (!state.enabled) return;
    try { await scanAutopilotInbox(); }
    catch (error) { logger.error({ err: error }, 'Autopilot scan failed'); }
  }, SCAN_INTERVAL_MS);
  timer.unref?.();
  logger.info({ enabled: state.enabled, hashtags: state.hashtags.length, intervalMs: SCAN_INTERVAL_MS }, 'Instagram autopilot discovery loop ready');
}

export async function stopAutopilot() {
  if (timer) clearInterval(timer);
  timer = null;
}
