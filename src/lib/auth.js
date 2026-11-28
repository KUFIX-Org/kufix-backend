import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { users } from '../db/schema.js';
import { SESSION_COOKIE, SESSION_MAX_AGE } from '../config/lookups.js';

const secret = String(process.env.SESSION_SECRET || '').trim();

if (!secret || secret === 'replace-with-a-long-random-secret') {
  throw new Error('SESSION_SECRET must be configured');
}

export { SESSION_COOKIE };

function sign(value) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

export function checkPassword(password, stored) {
  try {
    const [salt, hash] = String(stored || '').split(':');
    if (!salt || !hash) return false;
    return timingSafeEqual(Buffer.from(hash, 'hex'), scryptSync(password, salt, 64));
  } catch {
    return false;
  }
}

export function createSessionToken(id) {
  return `${id}.${sign(id)}`;
}

export function parseSessionToken(token) {
  if (!token) return null;
  const [id, signature] = String(token).split('.');
  if (!id || !signature || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  try {
    const expected = Buffer.from(sign(id), 'hex');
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
  return getUserFromToken(requestToken(req));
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
  if (!isAllowedOrigin(req)) return res.status(403).json({ error: 'Invalid origin' });
  return next();
}
