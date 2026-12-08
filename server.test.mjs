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
    const s = await (await fetch(base + '/api/chat/status')).json();
    assert.equal(s.configured, false);
    assert.equal((await fetch(base + '/api/chat', { method: 'POST' })).status, 503);
    assert.equal((await fetch(base + '/nope')).status, 404);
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
