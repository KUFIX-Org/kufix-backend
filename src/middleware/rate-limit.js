import { rateLimit } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { createClient } from 'redis';
import { logError } from '../lib/logger.js';

let redisClient;

export async function initializeRateLimitStore(env = process.env) {
  if (!env.REDIS_URL) {
    if (env.NODE_ENV === 'production') {
      throw new Error('REDIS_URL is required for production rate limiting');
    }
    return;
  }

  const client = createClient({ url: env.REDIS_URL });
  client.on('error', (error) => logError('rate_limit_redis_error', error));
  try {
    await client.connect();
    redisClient = client;
  } catch (error) {
    client.destroy();
    throw new Error('Unable to connect to the shared rate-limit store', { cause: error });
  }
}

export async function closeRateLimitStore() {
  const client = redisClient;
  redisClient = undefined;
  if (client?.isOpen) await client.quit();
}

export function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  limit = 600,
  skip,
  name = 'custom',
} = {}) {
  if (process.env.NODE_ENV === 'production' && !redisClient?.isOpen) {
    throw new Error('Shared rate-limit store must be initialized before creating API limiters');
  }

  const options = {
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: (req) => req.method === 'OPTIONS' || Boolean(skip?.(req)),
    handler: (_req, res) => {
      res.status(429).json({ error: 'Too many requests. Please try again later.' });
    },
  };
  if (redisClient?.isOpen) {
    options.store = new RedisStore({
      prefix: `kufix:${name}:`,
      sendCommand: (...args) => redisClient.sendCommand(args),
    });
  }
  return rateLimit(options);
}

export const apiRateLimiter = createRateLimiter({ name: 'api', limit: 600, skip: (req) => req.path === '/health' });
export const authRateLimiter = createRateLimiter({ name: 'auth', limit: 12 });
export const writeRateLimiter = createRateLimiter({ name: 'write', limit: 120 });
export const uploadRateLimiter = createRateLimiter({ name: 'upload', limit: 12 });
