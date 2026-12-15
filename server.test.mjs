import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, sanitizeCase, validateMessages } from './server.mjs';

test('sanitizeCase keeps only known string fields, max 600 chars', () => {
  const out = sanitizeCase({ model: 'KC', hack: 'x', year: 2024, symptoms: 'a'.repeat(1000) });
  assert.deepEqual(Object.keys(out).sort(), ['model', 'symptoms']);
  assert.equal(out.symptoms.length, 600);
  assert.deepEqual(sanitizeCase([]), {});
});

test('validateMessages accepts a simple user message and rejects bad input', () => {
  assert.equal(validateMessages([{ role: 'user', content: 'bonjour' }]).length, 1);
  assert.throws(() => validateMessages([]));
  assert.throws(() => validateMessages([{ role: 'assistant', content: 'x' }]));
  assert.throws(() => validateMessages([{ role: 'user', content: [{ type: 'image' }] }]));
});

test('health and chat status endpoints', async () => {
  const app = createApp({});
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.address().port}`;
  try {
    assert.equal((await fetch(base + '/health')).status, 200);
    const ocrScript = await fetch(base + '/js/ocr-reference.js');
    assert.equal(ocrScript.status, 200);
    assert.match(await ocrScript.text(), /DFOcrReference/);
    const poOcrScript = await fetch(base + '/js/po-reference-ocr.js');
    assert.equal(poOcrScript.status, 200);
    assert.match(await poOcrScript.text(), /readReference/);
    const s = await (await fetch(base + '/api/chat/status')).json();
    assert.equal(s.configured, false);
    assert.equal((await fetch(base + '/api/chat', { method: 'POST' })).status, 503);
    assert.equal((await fetch(base + '/nope')).status, 404);
  } finally { app.close(); }
});

test('PO document proxy validates Drive IDs and returns only PDF content', async () => {
  const calls = [];
  const pdf = Buffer.from('%PDF-1.4\ninvoice');
  const app = createApp({}, async (url, options) => {
    calls.push({ url, options });
    return new Response(pdf, { headers: { 'Content-Type': 'application/pdf' } });
  });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.address().port}`;
  try {
    const invalid = await fetch(base + '/po-document?id=https://example.com');
    assert.equal(invalid.status, 400);
    assert.equal(calls.length, 0);

    const res = await fetch(base + '/po-document?id=1W40tOlCb09zW7oOmDOAfUZ2');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), pdf);
    assert.equal(calls[0].url, 'https://drive.google.com/uc?export=download&id=1W40tOlCb09zW7oOmDOAfUZ2');
  } finally { app.close(); }
});

test('PO document proxy recognizes scanned invoice images', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);
  const app = createApp({}, async () => new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } }));
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.address().port}`;
  try {
    const res = await fetch(base + '/po-document?id=1W40tOlCb09zW7oOmDOAfUZ2');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), jpeg);
  } finally { app.close(); }
});

test('AI_BASE_URL normalization accepts full message endpoint URLs', async () => {
  const calls = [];
  const app = createApp({
    AI_API_KEY: 'provider-key',
    AI_MODEL: 'claude-3-5-sonnet',
    APP_ORIGINS: 'https://app.example',
    CHAT_ACCESS_TOKEN: '12345678901234567890',
    AI_BASE_URL: 'https://example.com/api/v1/messages'
  }, async (url, options) => {
    calls.push(url);
    return {
      ok: true,
      status: 200,
      async json() {
        return { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' };
      }
    };
  });
  await new Promise(r => app.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.address().port}`;
  try {
    const res = await fetch(base + '/api/chat', {
      method: 'POST',
      headers: {
        Origin: 'https://app.example',
        'Content-Type': 'application/json',
        Authorization: 'Bearer 12345678901234567890'
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] })
    });
    assert.equal(res.status, 200);
    assert.equal(calls[0], 'https://example.com/api/v1/messages');
  } finally { app.close(); }
});
