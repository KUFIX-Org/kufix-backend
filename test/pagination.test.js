import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paginate, parsePagination } from '../src/lib/http.js';

test('pagination applies bounded defaults and explicit limits', () => {
  assert.deepEqual(parsePagination({}), { page: 1, limit: 20, offset: 0 });
  assert.deepEqual(parsePagination({ page: '3', limit: '25' }), {
    page: 3,
    limit: 25,
    offset: 50,
  });
});

test('pagination rejects malformed, excessive, and expensive offsets', () => {
  for (const query of [
    { page: '0' },
    { page: '-1' },
    { page: '1.5' },
    { page: ['1', '2'] },
    { limit: '101' },
    { page: '10001', limit: '100' },
  ]) {
    assert.throws(() => parsePagination(query), { status: 400 });
  }
});

test('paginate fetches one extra row to report whether another page exists', async () => {
  let requestedLimit;
  let requestedOffset;
  const query = {
    limit(value) {
      requestedLimit = value;
      return this;
    },
    offset(value) {
      requestedOffset = value;
      return Promise.resolve([1, 2, 3]);
    },
  };

  const result = await paginate(query, { page: 2, limit: 2, offset: 2 });
  assert.equal(requestedLimit, 3);
  assert.equal(requestedOffset, 2);
  assert.deepEqual(result, {
    items: [1, 2],
    pagination: { page: 2, limit: 2, hasNextPage: true },
  });
});
