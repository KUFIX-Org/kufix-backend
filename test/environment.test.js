import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EnvironmentValidationError,
  validateEnvironment,
} from '../src/config/environment.js';

const developmentEnvironment = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/kufix',
  SESSION_SECRET: 's'.repeat(64),
  CLOUDINARY_CLOUD_NAME: 'cloud',
  CLOUDINARY_API_KEY: 'key',
  CLOUDINARY_API_SECRET: 'secret',
};

test('validates required environment and defaults the local port', () => {
  assert.deepEqual(validateEnvironment(developmentEnvironment), { port: 4000, trustProxyHops: 0 });
});

test('reports missing variable names without including their values', () => {
  assert.throws(
    () => validateEnvironment({ ...developmentEnvironment, CLOUDINARY_API_SECRET: '' }),
    (error) => {
      assert.ok(error instanceof EnvironmentValidationError);
      assert.deepEqual(error.variables, ['CLOUDINARY_API_SECRET']);
      assert.equal(error.message.includes('secret'), false);
      return true;
    }
  );
});

test('requires payment and explicit origin settings in production', () => {
  assert.throws(
    () => validateEnvironment({ ...developmentEnvironment, NODE_ENV: 'production' }),
    (error) => {
      assert.ok(error instanceof EnvironmentValidationError);
      assert.deepEqual(error.variables, [
        'PAYSTACK_SECRET_KEY',
        'REDIS_URL',
        'FRONTEND_ORIGIN',
        'BACKEND_ORIGIN',
      ]);
      return true;
    }
  );
});

test('accepts production settings and rejects malformed database URLs', () => {
  const productionEnvironment = {
    ...developmentEnvironment,
    NODE_ENV: 'production',
    PAYSTACK_SECRET_KEY: 'sk_live_configured',
    REDIS_URL: 'rediss://redis.example.test:6380',
    FRONTEND_ORIGIN: 'https://app.example.test',
    BACKEND_ORIGIN: 'https://api.example.test',
    PORT: '4444',
  };
  assert.deepEqual(validateEnvironment(productionEnvironment), { port: 4444, trustProxyHops: 0 });
  assert.deepEqual(
    validateEnvironment({ ...developmentEnvironment, TRUST_PROXY_HOPS: '1' }),
    { port: 4000, trustProxyHops: 1 }
  );
  assert.throws(
    () => validateEnvironment({ ...developmentEnvironment, TRUST_PROXY_HOPS: 'true' }),
    (error) => error.variables.includes('TRUST_PROXY_HOPS')
  );
  assert.throws(
    () => validateEnvironment({ ...developmentEnvironment, REDIS_URL: 'https://redis.example.test' }),
    (error) => error.variables.includes('REDIS_URL')
  );
  assert.throws(
    () => validateEnvironment({ ...developmentEnvironment, DATABASE_URL: 'mysql://localhost/db' }),
    (error) => error.variables.includes('DATABASE_URL')
  );
});
