import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isWhatsAppConnectionClosed,
  sendWhatsAppMessage
} from '../src/lib/whatsapp-send.js';

test('recognizes Baileys connection-closed errors', () => {
  assert.equal(isWhatsAppConnectionClosed({
    message: 'Connection Closed',
    output: { statusCode: 428 }
  }), true);
  assert.equal(isWhatsAppConnectionClosed(new Error('Connection Closed')), true);
  assert.equal(isWhatsAppConnectionClosed(new Error('Permission denied')), false);
});

test('waits for the socket before sending a reply', async () => {
  const calls = [];
  const sock = {
    async waitForSocketOpen() { calls.push('open'); },
    async sendMessage(jid, content, options) {
      calls.push(['send', jid, content, options]);
      return { key: { id: 'sent-1' } };
    }
  };

  const result = await sendWhatsAppMessage(
    sock,
    '123@s.whatsapp.net',
    { text: 'ready' },
    { quoted: { key: { id: 'incoming-1' } } }
  );

  assert.equal(result.key.id, 'sent-1');
  assert.equal(calls[0], 'open');
  assert.equal(calls[1][0], 'send');
});

test('skips reply when the socket closes before it is ready', async () => {
  let sent = false;
  let reported = false;
  const closed = Object.assign(new Error('Connection Closed'), {
    output: { statusCode: 428 }
  });
  const sock = {
    async waitForSocketOpen() { throw closed; },
    async sendMessage() { sent = true; }
  };

  const result = await sendWhatsAppMessage(
    sock,
    '123@s.whatsapp.net',
    { text: 'unavailable' },
    {},
    error => { reported = error === closed; }
  );

  assert.equal(result, null);
  assert.equal(sent, false);
  assert.equal(reported, true);
});

test('skips a reply when the socket closes during sendMessage', async () => {
  const sock = {
    async waitForSocketOpen() {},
    async sendMessage() { throw new Error('Connection Closed'); }
  };

  const result = await sendWhatsAppMessage(
    sock,
    '123@s.whatsapp.net',
    { text: 'unavailable' }
  );
  assert.equal(result, null);
});

test('propagates WhatsApp send errors unrelated to a closed socket', async () => {
  const sock = {
    async waitForSocketOpen() {},
    async sendMessage() { throw new Error('Message rejected'); }
  };

  await assert.rejects(
    () => sendWhatsAppMessage(sock, '123@s.whatsapp.net', { text: 'x' }),
    /Message rejected/
  );
});
