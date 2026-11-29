import { Router } from 'express';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providers, users } from '../db/schema.js';
import { checkPassword, hashPassword, requireUser } from '../lib/auth.js';
import { getCategories } from '../lib/marketplace.js';
import { savePublicUpload } from '../lib/upload.js';
import { singleAvatar } from '../middleware/upload.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, val } from '../lib/http.js';
import { authRateLimiter, uploadRateLimiter } from '../middleware/rate-limit.js';

const router = Router();

router.patch('/profile', uploadRateLimiter, requireUser(), singleAvatar, asyncHandler(async (req, res) => {
  const name = val(req.body?.name);
  const email = val(req.body?.email).toLowerCase();
  const phone = val(req.body?.phone);
  const location = val(req.body?.location);

  assert(
    name && name.length <= 180 && email.includes('@') && email.length <= 255 &&
      phone && phone.length <= 30 && location && location.length <= 180,
    'Please provide valid profile details'
  );

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`LOWER(${users.email}) = ${email}`)
    .limit(1);
  assert(!existing || existing.id === req.user.id, 'This email is already in use', 409);

  const categories = await getCategories();
  const [existingProvider] = req.user.role === 'provider'
    ? await db.select().from(providers).where(eq(providers.userId, req.user.id)).limit(1)
    : [];

  const category = val(req.body?.category);
  if (req.user.role === 'provider') {
    assert(
      categories.some((item) => item.name === category) || existingProvider?.category === category,
      'Please select a valid service category'
    );
  }

  const [updatedUser] = await db
    .update(users)
    .set({ name, email, phone, location })
    .where(eq(users.id, req.user.id))
    .returning();

  let updatedProvider = null;
  if (req.user.role === 'provider') {
    const servicesOffered = (Array.isArray(req.body?.servicesOffered)
      ? req.body.servicesOffered
      : req.body?.servicesOffered
      ? [req.body.servicesOffered]
      : [])
      .map(String)
      .filter((item) => item && item !== category)
      .slice(0, 12);

    let avatarUrl;
    if (req.file) {
      const uploaded = await savePublicUpload(req.file, 'avatars');
      assert(!uploaded.error, uploaded.error || 'Unable to save avatar');
      avatarUrl = uploaded.url;
    }

    const profile = {
      name,
      location,
      category,
      area: val(req.body?.area) || location,
      bio: val(req.body?.bio) || '',
      experience: val(req.body?.experience) || null,
      available: ['on', 'true', '1'].includes(String(req.body?.available || '')),
      servicesOffered: servicesOffered.join(', '),
    };
    if (avatarUrl) profile.avatar = avatarUrl;

    if (existingProvider) {
      [updatedProvider] = await db
        .update(providers)
        .set(profile)
        .where(eq(providers.userId, req.user.id))
        .returning();
    } else {
      [updatedProvider] = await db
        .insert(providers)
        .values({ ...profile, userId: req.user.id })
        .returning();
    }
  }

  res.json({ ok: true, user: updatedUser, provider: updatedProvider });
}));

router.post('/profile/password', authRateLimiter, requireUser(), asyncHandler(async (req, res) => {
  const current = val(req.body?.currentPassword);
  const password = val(req.body?.newPassword);
  const confirm = val(req.body?.confirmPassword);

  assert(current.length <= 512, 'Your current password is incorrect', 403);
  assert(await checkPassword(current, req.user.passwordHash), 'Your current password is incorrect', 403);
  assert(
    password.length >= 8 && password.length <= 512 && password === confirm,
    'New passwords must match and contain at least 8 characters'
  );

  await db
    .update(users)
    .set({ passwordHash: await hashPassword(password) })
    .where(eq(users.id, req.user.id));
  res.json({ ok: true, message: 'Your password has been changed.' });
}));

export default router;
