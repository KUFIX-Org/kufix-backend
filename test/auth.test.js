import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test:test@127.0.0.1:5432/test';
process.env.SESSION_SECRET ||= 'test-only-session-secret-that-is-long-enough';

const { checkPassword, createSessionToken, hashPassword, parseSessionToken } =
  await import('../src/lib/auth.js');
const { SESSION_MAX_AGE } = await import('../src/config/lookups.js');

const userId = 'c2fb1d80-101e-43f9-8447-821c52d088a7';

test('signed sessions expire and reject tampering and legacy non-expiring tokens', () => {
  const now = 1_800_000_000_000;
  const token = createSessionToken(userId, now);
  assert.equal(parseSessionToken(token, now), userId);
  assert.equal(parseSessionToken(token, now + SESSION_MAX_AGE * 1000), null);
  assert.equal(parseSessionToken(`${token.slice(0, -1)}0`, now), null);
  assert.equal(parseSessionToken(`${userId}.deadbeef`, now), null);
  assert.equal(parseSessionToken(`${token}.extra`, now), null);
});

test('password verification is asynchronous, timing-safe, and rejects malformed hashes', async () => {
  let eventLoopTurned = false;
  const hashing = hashPassword('a-strong-password');
  setImmediate(() => {
    eventLoopTurned = true;
  });
  const hash = await hashing;

  assert.equal(eventLoopTurned, true);
  assert.equal(await checkPassword('a-strong-password', hash), true);
  assert.equal(await checkPassword('a-different-password', hash), false);
  assert.equal(await checkPassword('password', 'malformed'), false);
  assert.equal(await checkPassword('x'.repeat(513), hash), false);
});
