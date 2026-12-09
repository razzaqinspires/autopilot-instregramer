import test from 'node:test';
import assert from 'node:assert/strict';
import { isOwnerSelfChat, isSelfAccessCommandAllowed } from '../src/lib/owner.js';

const ownerNumber = '6281234567890';
const sock = {
  user: {
    id: ownerNumber + ':7@s.whatsapp.net',
    lid: '123456789012345@lid'
  }
};

test('recognizes the owner self-chat PN JID', () => {
  assert.equal(isOwnerSelfChat({
    sock,
    jid: ownerNumber + '@s.whatsapp.net',
    ownerNumber
  }), true);
});

test('recognizes device-qualified self-chat JIDs', () => {
  assert.equal(isOwnerSelfChat({
    sock,
    jid: ownerNumber + ':12@s.whatsapp.net',
    ownerNumber
  }), true);
});

test('recognizes the exact account LID self-chat', () => {
  assert.equal(isOwnerSelfChat({
    sock,
    jid: '123456789012345@lid',
    ownerNumber
  }), true);
});

test('does not mistake another chat for the owner self-chat', () => {
  assert.equal(isOwnerSelfChat({
    sock,
    jid: '6289876543210@s.whatsapp.net',
    ownerNumber
  }), false);
});

test('rejects group chats', () => {
  assert.equal(isOwnerSelfChat({
    sock,
    jid: '120363000000000000@g.us',
    ownerNumber
  }), false);
});

test('rejects a self chat when configured owner differs from logged-in account', () => {
  assert.equal(isOwnerSelfChat({
    sock,
    jid: ownerNumber + '@s.whatsapp.net',
    ownerNumber: '6281111111111'
  }), false);
});

test('self-access enabled permits normal commands', () => {
  assert.equal(isSelfAccessCommandAllowed(true, 'igpost'), true);
});

test('self-access disabled keeps only the owner recovery command available', () => {
  assert.equal(isSelfAccessCommandAllowed(false, 'ping'), false);
  assert.equal(isSelfAccessCommandAllowed(false, 'igpost'), false);
  assert.equal(isSelfAccessCommandAllowed(false, 'selfaccess'), true);
  assert.equal(isSelfAccessCommandAllowed(false, 'self-access'), true);
});
