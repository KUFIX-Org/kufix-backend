import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { users } from '../db/schema.js';
import { SESSION_COOKIE, SESSION_MAX_AGE } from '../config/lookups.js';

const secret = String(process.env.SESSION_SECRET || '').trim();

if (!secret || secret === 'replace-with-a-long-random-secret') {
  throw new Error('SESSION_SECRET must be configured');
}

export { SESSION_COOKIE };

const scryptAsync = promisify(scrypt);

function sign(value) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length > 512) {
    throw new RangeError('Password length is outside the supported range');
  }
  const salt = randomBytes(16).toString('hex');
  const hash = await scryptAsync(password, salt, 64);
  return `${salt}:${hash.toString('hex')}`;
}

export async function checkPassword(password, stored) {
  try {
    if (typeof password !== 'string' || password.length > 512) return false;
    const [salt, hash] = String(stored || '').split(':');
    if (!/^[0-9a-f]{32}$/i.test(salt) || !/^[0-9a-f]{128}$/i.test(hash)) return false;
    const expected = Buffer.from(hash, 'hex');
    const actual = await scryptAsync(password, salt, 64);
    return timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function createSessionToken(id, now = Date.now()) {
  const expiresAt = Math.floor(now / 1000) + SESSION_MAX_AGE;
  const payload = `${id}.${expiresAt}`;
  return `${payload}.${sign(payload)}`;
}

export function parseSessionToken(token, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 200) return null;
  const [id, expiresAtValue, signature, extra] = token.split('.');
  if (
    extra !== undefined ||
    !/^[0-9a-f-]{36}$/i.test(id || '') ||
    !/^\d{10,13}$/.test(expiresAtValue || '') ||
    !/^[0-9a-f]{64}$/i.test(signature || '')
  ) {
    return null;
  }
  const expiresAt = Number(expiresAtValue);
  const nowSeconds = Math.floor(now / 1000);
  if (expiresAt <= nowSeconds || expiresAt > nowSeconds + SESSION_MAX_AGE) return null;
  try {
    const expected = Buffer.from(sign(`${id}.${expiresAtValue}`), 'hex');
    const received = Buffer.from(signature, 'hex');
    if (expected.length !== received.length || !timingSafeEqual(received, expected)) return null;
    return id;
  } catch {
    return null;
  }
}

function cookieOptions(req) {
  const sameSite = process.env.COOKIE_SAMESITE || 'lax';
  const secure =
    process.env.COOKIE_SECURE === 'true' ||
    process.env.NODE_ENV === 'production' ||
    String(process.env.BACKEND_ORIGIN || '').startsWith('https://') ||
    sameSite === 'none';

  return { httpOnly: true, secure, sameSite, path: '/' };
}

export function setSession(req, res, id) {
  const token = createSessionToken(id);
  res.cookie(SESSION_COOKIE, token, {
    ...cookieOptions(req),
    maxAge: SESSION_MAX_AGE * 1000,
  });
  return token;
}

export function clearSession(res) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/',
  });
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
  res.clearCookie('kufix_session', { path: '/' });
  res.clearCookie('kufix_session_v2', { path: '/' });
}

export function requestToken(req) {
  const auth = req.get('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  return req.cookies?.[SESSION_COOKIE] || bearer || null;
}

export async function getUserFromToken(token) {
  const id = parseSessionToken(token);
  if (!id) return null;
  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return user && !user.isSuspended ? user : null;
}

export async function getUser(req) {
  // An explicit, valid Bearer token wins over the cookie. This matters when
  // the browser holds a stale cookie it refuses to replace: the client can
  // still authenticate with the signed token it received at login.
  const auth = req.get('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (bearer) {
    const user = await getUserFromToken(bearer);
    if (user) return user;
  }
  return getUserFromToken(req.cookies?.[SESSION_COOKIE]);
}

export function requireUser(role) {
  return async (req, res, next) => {
    try {
      const user = await getUser(req);
      if (!user) return res.status(401).json({ error: 'Authentication required' });
      if (role && user.role !== role && user.role !== 'admin') {
        return res.status(403).json({ error: 'This action is not available for your account' });
      }
      req.user = user;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export function allowedRequestOrigins() {
  return [
    ...String(process.env.FRONTEND_ORIGIN || 'http://localhost:5173').split(','),
    ...String(process.env.BACKEND_ORIGIN || '').split(','),
  ]
    .map((origin) => {
      try {
        return new URL(origin.trim()).origin;
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export function isAllowedOrigin(req) {
  const origin = req.get('origin');
  if (!origin) return true;
  try {
    const parsedOrigin = new URL(origin);
    if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.origin !== origin) {
      return false;
    }
    return allowedRequestOrigins().includes(parsedOrigin.origin);
  } catch {
    return false;
  }
}

export function requireSameOrigin(req, res, next) {
  if (!isAllowedOrigin(req) || (!req.get('origin') && req.cookies?.[SESSION_COOKIE])) {
    return res.status(403).json({ error: 'Invalid origin' });
  }
  return next();
}
