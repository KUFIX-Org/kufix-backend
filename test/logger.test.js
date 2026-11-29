import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { Writable } from 'node:stream';
import { test } from 'node:test';
import { createLogger, createRequestLogger, logError } from '../src/lib/logger.js';

function captureLogger() {
  const lines = [];
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  return { logger: createLogger({ destination, pretty: false }), lines };
}

test('error logs omit messages and stack details', () => {
  const { logger: testLogger, lines } = captureLogger();
  logError('request_failed', new Error('password=do-not-log'), undefined, testLogger);

  const output = lines.join('');
  const record = JSON.parse(output);
  assert.equal(record.event, 'request_failed');
  assert.equal(record.errorType, 'Error');
  assert.equal(Object.hasOwn(record, 'message'), false);
  assert.equal(Object.hasOwn(record, 'stack'), false);
  assert.equal(output.includes('do-not-log'), false);
});

test('request logs use short flat fields and omit URLs and credentials', async () => {
  const { logger: testLogger, lines } = captureLogger();
  const app = express();
  app.use(createRequestLogger(testLogger));
  app.get('/users/:id', (_req, res) => res.sendStatus(200));

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let requestId;

  try {
    const { port } = server.address();
    const response = await fetch(
      `http://127.0.0.1:${port}/users/person%40example.com?token=do-not-log`,
      {
        headers: {
          Authorization: 'Bearer do-not-log',
          Cookie: 'session=do-not-log',
        },
      }
    );
    assert.equal(response.status, 200);
    assert.match(response.headers.get('x-request-id'), /^[0-9a-f-]{36}$/i);
    requestId = response.headers.get('x-request-id');
  } finally {
    server.close();
    await once(server, 'close');
  }

  const output = lines.join('');
  const record = JSON.parse(output);
  assert.equal(record.method, 'GET');
  assert.equal(record.route, '/users/:id');
  assert.equal(record.status, 200);
  assert.equal(typeof record.durationMs, 'number');
  assert.match(record.msg, /^GET \/users\/:id 200 \(\d+ms\)$/);
  assert.equal(Object.hasOwn(record, 'req'), false);
  assert.equal(Object.hasOwn(record, 'res'), false);
  assert.equal(record.requestId, requestId);
  assert.equal(output.includes('person%40example.com'), false);
  assert.equal(output.includes('do-not-log'), false);
});

test('Pino redacts sensitive fields if they are accidentally included', () => {
  const { logger: testLogger, lines } = captureLogger();
  testLogger.info(
    {
      req: {
        body: { email: 'person@example.com', password: 'do-not-log' },
        headers: { authorization: 'Bearer do-not-log', cookie: 'session=do-not-log' },
      },
    },
    'redaction check'
  );

  const output = lines.join('');
  assert.equal(output.includes('person@example.com'), false);
  assert.equal(output.includes('do-not-log'), false);
  assert.equal(output.split('[REDACTED]').length - 1, 4);
});
