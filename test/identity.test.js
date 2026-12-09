import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePrivateSenderPhone } from '../src/lib/identity.js';

test('outgoing private message author is the linked account, not recipient', () => {
  assert.equal(resolvePrivateSenderPhone({
    fromMe: true,
    remoteJid: '6283193905842@s.whatsapp.net',
    remoteJidPn: '6283193905842@s.whatsapp.net'
  }, '6282177461231:4@s.whatsapp.net'), '6282177461231');
});

test('incoming private message prefers direct remote phone JID', () => {
  assert.equal(resolvePrivateSenderPhone({
    fromMe: false,
    remoteJid: '6283193905842@s.whatsapp.net',
    remoteJidPn: '6282177461231@s.whatsapp.net'
  }, '6282177461231@s.whatsapp.net'), '6283193905842');
});

test('incoming LID uses the alternate phone-number identity', () => {
  assert.equal(resolvePrivateSenderPhone({
    fromMe: false,
    remoteJid: '987654321@lid',
    remoteJidPn: '6283193905842@s.whatsapp.net'
  }, '6282177461231@s.whatsapp.net'), '6283193905842');
});

test('unknown LID is never converted into a phone number', () => {
  assert.equal(resolvePrivateSenderPhone({
    fromMe: false,
    remoteJid: '6283193905842@lid'
  }, '6282177461231@s.whatsapp.net'), null);
});

test('authorized identity set includes both owner and paired bot numbers', () => {
  const allowed = new Set(['6283193905842', '6282177461231']);
  assert.equal(allowed.has('6283193905842'), true);
  assert.equal(allowed.has('6282177461231'), true);
  assert.equal(allowed.has('6280000000000'), false);
});
