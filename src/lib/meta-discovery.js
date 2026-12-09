import { mkdir, readFile, rename, writeFile, chmod } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const ROOT = path.resolve('./data/autopilot');
const FILE = path.join(ROOT, 'discovery.json');
const API_VERSION = process.env.META_GRAPH_VERSION || 'v27.0';
const API_BASE = (process.env.META_GRAPH_BASE_URL || 'https://graph.facebook.com').replace(/\/+$/, '');
const MAX_NEW_HASHTAGS_PER_WEEK = 30;
const HASHTAGS_PER_CYCLE = 5;

async function loadStore() {
  await mkdir(ROOT, { recursive: true, mode: 0o700 });
  try {
    const parsed = JSON.parse(await readFile(FILE, 'utf8'));
    if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.candidates)) throw new Error('Invalid discovery checkpoint schema.');
    return parsed;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { schemaVersion: 1, candidates: [], usedHashtags: [], nextHashtagIndex: 0, lastCheckedAt: null };
  }
}

async function saveStore(store) {
  const temp = FILE + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, JSON.stringify(store, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    await rename(temp, FILE);
    await chmod(FILE, 0o600).catch(() => {});
  } catch (error) {
    const fs = await import('node:fs/promises');
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}

async function graphGet(pathname, params) {
  const url = new URL(API_BASE + '/' + API_VERSION + '/' + pathname);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.error) {
    const message = body.error?.message || response.statusText || 'Meta Graph API request failed';
    throw new Error('Meta Graph API: ' + message.slice(0, 350));
  }
  return body;
}

/**
 * Official Graph API hashtag discovery returns metadata only. It does not
 * fetch third-party video bytes or grant rights to republish those videos.
 */
export async function discoverHashtagCandidates(hashtags) {
  const token = String(process.env.META_ACCESS_TOKEN || '').trim();
  const userId = String(process.env.META_IG_USER_ID || '').trim();
  if (!token || !userId) {
    throw new Error('Set META_ACCESS_TOKEN and META_IG_USER_ID for official hashtag discovery.');
  }
  const tags = [...new Set((hashtags || []).map(tag => String(tag).replace(/^#/, '').toLowerCase()).filter(Boolean))].slice(0, 30);
  if (!tags.length) throw new Error('Configure hashtags with .igauto tags first.');

  const store = await loadStore();
  if (!Array.isArray(store.usedHashtags)) store.usedHashtags = [];
  const cutoff = Date.now() - 7 * 24 * 60 * 60_000;
  store.usedHashtags = store.usedHashtags.filter(item => Date.parse(item.usedAt) >= cutoff);
  const cursor = Number.isInteger(store.nextHashtagIndex) ? store.nextHashtagIndex % tags.length : 0;
  const batch = [];
  for (let i = 0; i < Math.min(HASHTAGS_PER_CYCLE, tags.length); i += 1) batch.push(tags[(cursor + i) % tags.length]);
  store.nextHashtagIndex = (cursor + batch.length) % tags.length;
  const used = new Map(store.usedHashtags.map(item => [item.tag, item.usedAt]));
  const knownNewTags = new Set(store.usedHashtags.map(item => item.tag));
  const checked = [];
  let skippedQuota = 0;
  for (const tag of batch) {
    if (!used.has(tag) && knownNewTags.size >= MAX_NEW_HASHTAGS_PER_WEEK) {
      skippedQuota += 1;
      continue;
    }
    if (!used.has(tag)) {
      store.usedHashtags.push({ tag, usedAt: new Date().toISOString() });
      knownNewTags.add(tag);
    }
    checked.push(tag);
  }
  // Persist the rolling hashtag budget before network calls so a failed request
  // cannot cause the same newly selected hashtag to be counted as unused.
  await saveStore(store);
  const known = new Set(store.candidates.map(item => item.id));
  let discovered = 0;
  for (const tag of checked) {
    const search = await graphGet('ig_hashtag_search', { user_id: userId, q: tag, access_token: token });
    const hashtagId = search.data?.[0]?.id;
    if (!hashtagId) continue;
    const recent = await graphGet(hashtagId + '/recent_media', {
      user_id: userId,
      fields: 'id,caption,media_type,permalink,timestamp,username',
      limit: 25,
      access_token: token
    });
    for (const item of recent.data || []) {
      if (!item.id || item.media_type !== 'VIDEO' || known.has(String(item.id))) continue;
      known.add(String(item.id));
      store.candidates.unshift({
        id: String(item.id),
        hashtag: tag,
        mediaType: item.media_type || null,
        username: item.username || null,
        permalink: item.permalink || null,
        caption: String(item.caption || '').slice(0, 2200),
        timestamp: item.timestamp || null,
        discoveredAt: new Date().toISOString(),
        reuseStatus: 'review_required'
      });
      discovered += 1;
    }
  }
  store.candidates = store.candidates.slice(0, 2000);
  store.lastCheckedAt = new Date().toISOString();
  await saveStore(store);
  return { hashtagsChecked: checked.length, discovered, total: store.candidates.length, skippedQuota, lastCheckedAt: store.lastCheckedAt };
}

export async function listDiscoveredCandidates(limit = 10) {
  const store = await loadStore();
  return store.candidates.slice(0, Math.max(1, Math.min(50, limit)));
}
