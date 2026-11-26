import { Router } from 'express';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providers, users } from '../db/schema.js';
import {
  checkPassword,
  clearSession,
  getUser,
  getUserFromToken,
  hashPassword,
  setSession,
} from '../lib/auth.js';
import { asyncHandler, httpError } from '../middleware/error.js';

const router = Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateCredentials(body) {
  const email = String(body?.email || '').trim().toLowerCase();
  const password = String(body?.password || '');
  if (!email || !password) throw httpError(400, 'Email and password are required');
  return { email, password };
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, location: user.location, phone: user.phone };
}

router.post('/register', asyncHandler(async (req, res) => {
  const { name, email, phone, location, password, role } = req.body || {};
  const cleanName = String(name || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPhone = String(phone || '').trim();
  const cleanLocation = String(location || 'Abuja').trim();
  const cleanPassword = String(password || '');

  if (!cleanName || !cleanEmail || !cleanPhone || cleanPassword.length < 8) {
    throw httpError(400, 'Name, email, phone and a password of at least 8 characters are required');
  }
  if (!['customer', 'provider'].includes(role)) {
    throw httpError(400, 'Choose customer or provider');
  }

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`LOWER(${users.email}) = ${cleanEmail}`)
    .limit(1);
  if (existing) throw httpError(409, 'An account with that email already exists');

  const [user] = await db
    .insert(users)
    .values({
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      location: cleanLocation,
      passwordHash: hashPassword(cleanPassword),
      role,
    })
    .returning();

  if (role === 'provider') {
    const category = String(req.body?.category || '').trim();
    const bio = String(req.body?.bio || '').trim();
    if (!category || !bio) throw httpError(400, 'Please add your service category and description');
    const servicesOffered = (Array.isArray(req.body?.servicesOffered)
      ? req.body.servicesOffered
      : req.body?.servicesOffered
      ? [req.body.servicesOffered]
      : [])
      .map(String)
      .filter((item) => item && item !== category)
      .slice(0, 12);
    await db.insert(providers).values({
      userId: user.id,
      name: cleanName,
      category,
      location: cleanLocation,
      area: cleanLocation,
      bio,
      servicesOffered: servicesOffered.join(', '),
      verification: 'Not verified',
    });
  }

  const token = setSession(req, res, user.id);
  res.status(201).json({ ok: true, token, user: publicUser(user) });
}));

router.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = validateCredentials(req.body);
  const [user] = await db
    .select()
    .from(users)
    .where(sql`LOWER(${users.email}) = ${email}`)
    .limit(1);

  if (!user || user.isSuspended || !checkPassword(password, user.passwordHash)) {
    throw httpError(401, 'Invalid email or password, or the account is suspended');
  }

  const token = setSession(req, res, user.id);
  res.json({ ok: true, token, user: publicUser(user) });
}));

router.post('/logout', (req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

router.post('/session', asyncHandler(async (req, res) => {
  const token = String(req.body?.t || req.query?.t || '');
  if (!UUID.test(token.split('.')[0])) throw httpError(400, 'A valid session token is required');
  const user = await getUserFromToken(token);
  if (!user) throw httpError(401, 'Invalid session token');
  setSession(req, res, user.id);
  res.json({ ok: true, user: publicUser(user) });
}));

router.get('/me', asyncHandler(async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Authentication required' });
  return res.json({ user: publicUser(user) });
}));

export default router;
