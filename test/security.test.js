import 'dotenv/config';
import assert from 'node:assert/strict';
import cookieParser from 'cookie-parser';
import express from 'express';
import { once } from 'node:events';
import { test } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:5432/test';
process.env.SESSION_SECRET ||= 'test-only-session-secret-that-is-long-enough';
process.env.FRONTEND_ORIGIN = 'https://app.example.test';
process.env.BACKEND_ORIGIN = 'https://api.example.test';

const { requireSameOrigin, requireUser } = await import('../src/lib/auth.js');
const { createRateLimiter, initializeRateLimitStore } = await import('../src/middleware/rate-limit.js');
const { default: app } = await import('../src/app.js');
const { openApiSpec } = await import('../openapi/index.js');

async function withServer(handler, callback) {
  const server = handler.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    return await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    await once(server, 'close');
  }
}

test('rate limiter rejects excess requests and leaves CORS preflight uncounted', async () => {
  const testApp = express();
  testApp.use(createRateLimiter({ limit: 2, windowMs: 60_000 }));
  testApp.all('/', (_req, res) => res.sendStatus(204));

  await withServer(testApp, async (origin) => {
    for (let index = 0; index < 5; index += 1) {
      const preflight = await fetch(origin, { method: 'OPTIONS' });
      assert.equal(preflight.status, 204);
    }

    assert.equal((await fetch(origin)).status, 204);
    assert.equal((await fetch(origin)).status, 204);
    const limited = await fetch(origin);
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get('ratelimit'));
    assert.deepEqual(await limited.json(), {
      error: 'Too many requests. Please try again later.',
    });
  });
});

test('production rate limiting requires a shared Redis URL', async () => {
  await assert.rejects(
    initializeRateLimitStore({ NODE_ENV: 'production' }),
    { message: 'REDIS_URL is required for production rate limiting' }
  );
});

test('state-changing requests with session cookies require an allowed origin', async () => {
  const testApp = express();
  testApp.use(cookieParser());
  testApp.post('/', requireSameOrigin, (_req, res) => res.sendStatus(204));

  await withServer(testApp, async (origin) => {
    const withoutOrigin = await fetch(origin, {
      method: 'POST',
      headers: { Cookie: 'kufix_session_v3=opaque' },
    });
    assert.equal(withoutOrigin.status, 403);

    const foreignOrigin = await fetch(origin, {
      method: 'POST',
      headers: {
        Cookie: 'kufix_session_v3=opaque',
        Origin: 'https://attacker.example',
      },
    });
    assert.equal(foreignOrigin.status, 403);

    const allowedOrigin = await fetch(origin, {
      method: 'POST',
      headers: {
        Cookie: 'kufix_session_v3=opaque',
        Origin: 'https://app.example.test',
      },
    });
    assert.equal(allowedOrigin.status, 204);

    const bearerRequest = await fetch(origin, {
      method: 'POST',
      headers: { Authorization: 'Bearer opaque' },
    });
    assert.equal(bearerRequest.status, 204);
  });
});

test('private middleware rejects unauthenticated requests', async () => {
  const testApp = express();
  testApp.get('/', requireUser(), (_req, res) => res.sendStatus(204));

  await withServer(testApp, async (origin) => {
    const response = await fetch(origin);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Authentication required' });
  });
});

test('OpenAPI describes paginated, protected, and rate-limited endpoints', () => {
  const dashboard = openApiSpec.paths['/api/dashboard'].get;
  assert.ok(dashboard.security);
  assert.ok(dashboard.parameters.some((parameter) => parameter.name === 'page'));
  assert.ok(dashboard.parameters.some((parameter) => parameter.name === 'limit'));
  assert.ok(dashboard.responses[429]);
  assert.ok(openApiSpec.paths['/api/wallet/escrows'].get.security);
});

test('application responses include security headers and Swagger permits its inline UI bootstrap', async () => {
  await withServer(app, async (origin) => {
    const apiResponse = await fetch(`${origin}/api/not-a-route`);
    assert.equal(apiResponse.status, 404);
    assert.equal(apiResponse.headers.get('x-powered-by'), null);
    assert.equal(apiResponse.headers.get('x-content-type-options'), 'nosniff');
    assert.match(apiResponse.headers.get('content-security-policy'), /default-src 'self'/);

    const docsResponse = await fetch(`${origin}/api/docs/`);
    assert.equal(docsResponse.status, 200);
    assert.match(docsResponse.headers.get('content-security-policy'), /script-src[^;]*'unsafe-inline'/);
  });
});
