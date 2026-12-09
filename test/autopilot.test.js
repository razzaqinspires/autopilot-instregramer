import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getLocalDateKey,
  zonedTimeToUtc,
  selectNextPostingSlot,
  hasLockedHashtagMatch,
  validateContentRights
} from '../src/lib/autopilot-policy.js';

test('WIB date keys and UTC conversion are stable', () => {
  const instant = new Date('2026-12-09T02:00:00.000Z');
  assert.equal(getLocalDateKey(instant, 'Asia/Jakarta'), '2026-12-09');
  assert.equal(zonedTimeToUtc(2026, 12, 9, 9, 0, 'Asia/Jakarta').toISOString(), '2026-12-09T02:00:00.000Z');
});

test('scheduler chooses the next free local slot and rolls into next day', () => {
  const now = new Date('2026-12-09T03:00:00.000Z'); // 10:00 WIB
  const jobs = [
    { status: 'published', scheduledAt: '2026-12-09T02:00:00.000Z', publishedAt: '2026-12-09T02:05:00.000Z' },
    { status: 'queued', scheduledAt: '2026-12-09T05:00:00.000Z' },
    { status: 'queued', scheduledAt: '2026-12-09T10:00:00.000Z' }
  ];
  const next = selectNextPostingSlot({ now, jobs, timezone: 'Asia/Jakarta', slots: ['09:00', '12:00', '17:00'], maxPerDay: 3 });
  assert.equal(next.toISOString(), '2026-12-10T02:00:00.000Z');
});

test('scheduler skips full dates and finds the next day', () => {
  const jobs = ['02:00:00.000Z', '05:00:00.000Z', '10:00:00.000Z'].map(time => ({
    status: 'queued', scheduledAt: '2026-12-09T' + time
  }));
  const next = selectNextPostingSlot({
    now: new Date('2026-12-09T01:00:00.000Z'),
    jobs,
    timezone: 'Asia/Jakarta',
    slots: ['09:00', '12:00', '17:00'],
    maxPerDay: 3
  });
  assert.equal(next.toISOString(), '2026-12-10T02:00:00.000Z');
});

test('hashtag lock is case-insensitive and strips hash prefixes', () => {
  assert.equal(hasLockedHashtagMatch(['#AI', 'Robotics'], ['robotics']), true);
  assert.equal(hasLockedHashtagMatch(['music'], ['robotics']), false);
  assert.equal(hasLockedHashtagMatch(['robotics'], []), false);
});

test('content must be owned or have a license reference', () => {
  assert.equal(validateContentRights({ rights: 'owned' }), true);
  assert.equal(validateContentRights({ rights: 'licensed', licenseProof: 'contract-123' }), true);
  assert.equal(validateContentRights({ rights: 'licensed' }), false);
  assert.equal(validateContentRights({ rights: 'unknown' }), false);
});
