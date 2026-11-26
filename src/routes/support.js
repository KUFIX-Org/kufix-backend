import { Router } from 'express';
import { db } from '../db/index.js';
import { supportRequests } from '../db/schema.js';
import { getUser } from '../lib/auth.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { val } from '../lib/http.js';

const router = Router();

router.post('/support', asyncHandler(async (req, res) => {
  const user = await getUser(req);
  const name = val(req.body?.name) || user?.name || '';
  const email = val(req.body?.email).toLowerCase() || user?.email || '';
  const subject = val(req.body?.subject);
  const message = val(req.body?.message);

  if (!name || !email.includes('@') || !subject || !message) {
    throw httpError(400, 'Please complete all required fields');
  }

  const [created] = await db
    .insert(supportRequests)
    .values({
      userId: user?.id || null,
      name,
      email,
      phone: val(req.body?.phone) || null,
      subject,
      message,
    })
    .returning();

  res.status(201).json({ ok: true, request: created });
}));

export default router;
