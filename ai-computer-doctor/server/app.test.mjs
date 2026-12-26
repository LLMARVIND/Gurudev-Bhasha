import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from './app.mjs';

let server;
let origin;

before(async () => {
  server = createApp({ staticDir: null }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('health endpoint reports offline mode when no provider is configured', async () => {
  const response = await fetch(`${origin}/api/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { onlineConfigured: false, model: null });
});

test('troubleshooting returns a matching offline guide', async () => {
  const response = await fetch(`${origin}/api/troubleshoot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ problem: 'My Wi-Fi has no internet' }),
  });
  const answer = await response.json();
  assert.equal(response.status, 200);
  assert.equal(answer.source, 'offline');
  assert.equal(answer.title, 'Wi-Fi or internet is not working');
  assert.ok(answer.steps.length >= 3);
});

test('troubleshooting rejects blank and oversized descriptions', async () => {
  for (const problem of ['', 'x'.repeat(1001)]) {
    const response = await fetch(`${origin}/api/troubleshoot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problem }),
    });
    assert.equal(response.status, 400);
  }
});

test('provider failures safely fall back to the offline guide', async () => {
  const app = createApp({
    staticDir: null,
    aiConfig: { apiKey: 'configured', model: 'test-model', baseUrl: 'https://provider.test/v1' },
    fetchImpl: async () => new Response('unavailable', { status: 503 }),
  });
  const temporary = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => temporary.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${temporary.address().port}/api/troubleshoot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problem: 'The printer will not print' }),
    });
    const answer = await response.json();
    assert.equal(response.status, 200);
    assert.equal(answer.source, 'offline');
    assert.equal(answer.title, 'Printer will not print');
  } finally {
    await new Promise((resolve, reject) => temporary.close((error) => error ? reject(error) : resolve()));
  }
});

test('configured provider answer is validated and returned as online', async () => {
  const app = createApp({
    staticDir: null,
    aiConfig: { apiKey: 'configured', model: 'test-model', baseUrl: 'https://provider.test/v1' },
    fetchImpl: async (_url, options) => {
      assert.equal(options.headers.Authorization, 'Bearer configured');
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ title: 'Audio help', summary: 'Check your output.', steps: ['Select your speakers.', 'Check the volume.', 'Restart the app.'] }) } }],
      });
    },
  });
  const temporary = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => temporary.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${temporary.address().port}/api/troubleshoot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problem: 'No sound' }),
    });
    assert.deepEqual(await response.json(), {
      title: 'Audio help',
      summary: 'Check your output.',
      steps: ['Select your speakers.', 'Check the volume.', 'Restart the app.'],
      source: 'online',
    });
  } finally {
    await new Promise((resolve, reject) => temporary.close((error) => error ? reject(error) : resolve()));
  }
});

test('malformed provider answers fall back to the offline guide', async () => {
  const app = createApp({
    staticDir: null,
    aiConfig: { apiKey: 'configured', model: 'test-model', baseUrl: 'https://provider.test/v1' },
    fetchImpl: async () => Response.json({
      choices: [{ message: { content: JSON.stringify({ title: 'Incomplete', summary: 'Too few steps.', steps: ['Try again.'] }) } }],
    }),
  });
  const temporary = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => temporary.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${temporary.address().port}/api/troubleshoot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problem: 'My computer is slow' }),
    });
    const answer = await response.json();
    assert.equal(answer.source, 'offline');
    assert.equal(answer.title, 'Computer feels slow or freezes');
  } finally {
    await new Promise((resolve, reject) => temporary.close((error) => error ? reject(error) : resolve()));
  }
});
