export function getZonedParts(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return { year: Number(value.year), month: Number(value.month), day: Number(value.day), hour: Number(value.hour), minute: Number(value.minute) };
}

export function getLocalDateKey(date, timezone) {
  const p = getZonedParts(date, timezone);
  return [p.year, String(p.month).padStart(2, '0'), String(p.day).padStart(2, '0')].join('-');
}

export function zonedTimeToUtc(year, month, day, hour, minute, timezone) {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  for (let i = 0; i < 3; i += 1) {
    const p = getZonedParts(new Date(guess), timezone);
    const represented = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    guess += target - represented;
  }
  return new Date(guess);
}

function shiftDate(year, month, day, amount) {
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function activeForDate(jobs, key, timezone) {
  return jobs.filter(job => ['queued', 'publishing', 'published'].includes(job.status) &&
    getLocalDateKey(new Date(job.status === 'published' && job.publishedAt ? job.publishedAt : job.scheduledAt), timezone) === key);
}

export function selectNextPostingSlot({ now = new Date(), jobs = [], timezone = 'Asia/Jakarta', slots = ['09:00', '12:00', '17:00'], maxPerDay = 3, horizonDays = 45 }) {
  const today = getZonedParts(now, timezone);
  for (let dayOffset = 0; dayOffset < horizonDays; dayOffset += 1) {
    const day = shiftDate(today.year, today.month, today.day, dayOffset);
    const key = [day.year, String(day.month).padStart(2, '0'), String(day.day).padStart(2, '0')].join('-');
    const daily = activeForDate(jobs, key, timezone);
    if (daily.length >= maxPerDay) continue;
    for (const slot of [...slots].sort()) {
      const [hour, minute] = slot.split(':').map(Number);
      const candidate = zonedTimeToUtc(day.year, day.month, day.day, hour, minute, timezone);
      if (candidate.getTime() < now.getTime() + 60_000) continue;
      if (daily.some(job => Math.abs(Date.parse(job.scheduledAt) - candidate.getTime()) < 60_000)) continue;
      return candidate;
    }
  }
  throw new Error('No available autopilot slot found in the next ' + horizonDays + ' days.');
}

export function hasLockedHashtagMatch(candidateTags, lockedTags) {
  const candidate = new Set((Array.isArray(candidateTags) ? candidateTags : []).map(tag => String(tag).replace(/^#/, '').toLowerCase()));
  return Array.isArray(lockedTags) && lockedTags.some(tag => candidate.has(String(tag).replace(/^#/, '').toLowerCase()));
}

export function validateContentRights(metadata) {
  if (!metadata || !['owned', 'licensed'].includes(metadata.rights)) return false;
  return metadata.rights !== 'licensed' || Boolean(String(metadata.licenseProof || '').trim());
}
