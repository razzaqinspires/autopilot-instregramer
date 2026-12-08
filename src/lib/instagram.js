import { config } from '../config.js';

const apiBase = () => `https://graph.facebook.com/${config.instagram.graphVersion}`;

function credentials() {
  const { userId, accessToken } = config.instagram;
  if (!userId || !accessToken) throw new Error('Instagram credentials are incomplete. Set IG_USER_ID and IG_ACCESS_TOKEN.');
  return { userId, accessToken };
}

async function graphPost(endpoint, params) {
  const { accessToken } = credentials();
  const body = new URLSearchParams({ ...params, access_token: accessToken });
  const response = await fetch(`${apiBase()}/${endpoint}`, { method: 'POST', body });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) {
    throw new Error(payload.error?.message || `Instagram Graph API error (${response.status}).`);
  }
  return payload;
}

async function graphGet(endpoint) {
  const { accessToken } = credentials();
  const response = await fetch(`${apiBase()}/${endpoint}?${new URLSearchParams({ fields: 'status_code,status', access_token: accessToken })}`);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) throw new Error(payload.error?.message || `Instagram API error (${response.status}).`);
  return payload;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitUntilReady(containerId, attempts = 24) {
  for (let i = 0; i < attempts; i++) {
    const status = await graphGet(containerId);
    const code = status.status_code;
    if (code === 'FINISHED' || code === 'PUBLISHED') return;
    if (code === 'ERROR' || code === 'EXPIRED') throw new Error(`Instagram media processing failed: ${status.status || code}`);
    await sleep(5000);
  }
  throw new Error('Instagram media is still processing. Try again later.');
}

export function instagramConfigured() {
  return Boolean(config.instagram.userId && config.instagram.accessToken);
}

export async function publishImage({ mediaUrl, caption }) {
  const { userId } = credentials();
  const container = await graphPost(`${userId}/media`, {
    image_url: mediaUrl,
    caption
  });
  if (!container.id) throw new Error('Instagram did not return a media container ID.');
  const published = await graphPost(`${userId}/media_publish`, { creation_id: container.id });
  return published.id;
}

export async function publishReel({ mediaUrl, caption }) {
  const { userId } = credentials();
  const container = await graphPost(`${userId}/media`, {
    media_type: 'REELS',
    video_url: mediaUrl,
    caption,
    share_to_feed: 'true'
  });
  if (!container.id) throw new Error('Instagram did not return a media container ID.');
  await waitUntilReady(container.id);
  const published = await graphPost(`${userId}/media_publish`, { creation_id: container.id });
  return published.id;
}
