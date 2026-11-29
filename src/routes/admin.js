import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providers, quoteRequests, reviews, serviceCategories, supportRequests, users, verificationDocuments } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
import { VERIFICATION_LEVELS } from '../config/lookups.js';
import {
  approveWithdrawal,
  pendingWithdrawalsFor,
  reconcileWithdrawal,
  rejectWithdrawal,
} from '../lib/wallet.js';
import { latestLevelFor } from '../lib/verification.js';
import { SUPPORT_STATUSES } from '../config/lookups.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, parsePagination, requireValidId, val } from '../lib/http.js';

const router = Router();
router.use(requireUser('admin'));

router.get('/withdrawals', asyncHandler(async (req, res) => {
  const result = await pendingWithdrawalsFor(parsePagination(req.query, { defaultLimit: 50 }));
  res.json({ withdrawals: result.items, pagination: result.pagination });
}));

router.patch('/support/:id', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Support request not found');
  const status = val(req.body?.status);
  const response = val(req.body?.response);
  assert(SUPPORT_STATUSES.includes(status), 'Invalid support update');

  const [updated] = await db
    .update(supportRequests)
    .set({ status, response: response || null })
    .where(eq(supportRequests.id, id))
    .returning();
  if (!updated) throw httpError(404, 'Support request not found');
  res.json({ ok: true, request: updated });
}));

router.post('/withdrawals/:id/approve', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Withdrawal not found');
  const result = await approveWithdrawal(id);
  assert(result.ok, result.message || 'Unable to approve withdrawal');
  res.json({ ok: true, message: result.message });
}));

router.post('/withdrawals/:id/reject', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Withdrawal not found');
  const ok = await rejectWithdrawal(id);
  assert(ok, 'Withdrawal could not be rejected');
  res.json({ ok: true, message: 'Withdrawal rejected; funds restored.' });
}));

router.post('/withdrawals/:id/reconcile', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Withdrawal not found');
  const result = await reconcileWithdrawal(id);
  assert(result.ok, result.message || 'Unable to reconcile withdrawal');
  res.json({ ok: true, message: result.message });
}));

router.post('/verification/documents/:id/approve', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Document not found');
  const [document] = await db
    .select()
    .from(verificationDocuments)
    .where(eq(verificationDocuments.id, id))
    .limit(1);
  if (!document) throw httpError(404, 'Document not found');

  const [updated] = await db
    .update(verificationDocuments)
    .set({
      status: 'approved',
      reviewedById: req.user.id,
      reviewedAt: new Date(),
      adminNote: val(req.body?.note) || null,
    })
    .where(eq(verificationDocuments.id, id))
    .returning();

  const level = await latestLevelFor(document.providerId);
  if (level) {
    await db.update(providers).set({ verification: level }).where(eq(providers.id, document.providerId));
  }
  res.json({ ok: true, document: updated, verification: level });
}));

router.post('/verification/documents/:id/reject', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Document not found');
  const [updated] = await db
    .update(verificationDocuments)
    .set({
      status: 'rejected',
      reviewedById: req.user.id,
      reviewedAt: new Date(),
      adminNote: val(req.body?.note) || null,
    })
    .where(eq(verificationDocuments.id, id))
    .returning();
  if (!updated) throw httpError(404, 'Document not found');
  res.json({ ok: true, document: updated });
}));

router.post('/verification/documents/:id/more-info', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Document not found');
  const [updated] = await db
    .update(verificationDocuments)
    .set({
      status: 'needs_info',
      reviewedById: req.user.id,
      reviewedAt: new Date(),
      adminNote: val(req.body?.note) || 'Please provide additional information.',
    })
    .where(eq(verificationDocuments.id, id))
    .returning();
  if (!updated) throw httpError(404, 'Document not found');
  res.json({ ok: true, document: updated });
}));

router.patch('/providers/:id/verification', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Provider not found');
  const verification = val(req.body?.verification);
  const confirmed = ['on', 'true', '1'].includes(String(req.body?.confirmed || ''));
  assert(
    VERIFICATION_LEVELS.includes(verification) && (verification === 'Not verified' || confirmed),
    'Confirm the check before changing the verification label'
  );
  const [updated] = await db
    .update(providers)
    .set({ verification })
    .where(eq(providers.id, id))
    .returning();
  if (!updated) throw httpError(404, 'Provider not found');
  res.json({ ok: true, provider: updated });
}));

router.patch('/users/:id/status', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Account not found');
  assert(id !== req.user.id, 'You cannot change your own account');
  const suspendValue = req.body?.suspend ?? req.body?.isSuspended ?? '';
  const isSuspended = ['true', '1', 'on'].includes(String(suspendValue));
  const [updated] = await db
    .update(users)
    .set({ isSuspended })
    .where(eq(users.id, id))
    .returning();
  if (!updated) throw httpError(404, 'Account not found');
  res.json({ ok: true, user: { id: updated.id, isSuspended: updated.isSuspended } });
}));

router.patch('/reviews/:id/hide', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Review not found');
  const hidden = ['true', '1', 'on'].includes(String(req.body?.hidden || ''));
  const [updated] = await db
    .update(reviews)
    .set({ hidden })
    .where(eq(reviews.id, id))
    .returning();
  if (!updated) throw httpError(404, 'Review not found');
  res.json({ ok: true, review: updated });
}));

router.post('/categories', asyncHandler(async (req, res) => {
  const name = val(req.body?.name);
  const description = val(req.body?.description);
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
  assert(name && name.length <= 100 && description && description.length <= 255 && slug, 'Provide a valid category name and description');

  try {
    const [created] = await db
      .insert(serviceCategories)
      .values({ name, slug, description, icon: 'Wrench', tone: 'mint' })
      .returning();
    res.status(201).json({ ok: true, category: created });
  } catch {
    throw httpError(409, 'A category with that name already exists');
  }
}));

router.patch('/categories/:id', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Category not found');
  const name = val(req.body?.name);
  const description = val(req.body?.description);
  assert(name && name.length <= 100 && description && description.length <= 255, 'Provide a valid name and description');

  const [old] = await db.select().from(serviceCategories).where(eq(serviceCategories.id, id)).limit(1);
  if (!old) throw httpError(404, 'Category not found');

  try {
    const updated = await db.transaction(async (tx) => {
      const [category] = await tx
        .update(serviceCategories)
        .set({ name, description })
        .where(eq(serviceCategories.id, id))
        .returning();
      if (old.name !== name) {
        await tx.update(providers).set({ category: name }).where(eq(providers.category, old.name));
        await tx.update(quoteRequests).set({ category: name }).where(eq(quoteRequests.category, old.name));
      }
      return category;
    });
    res.json({ ok: true, category: updated });
  } catch {
    throw httpError(409, 'A category with that name already exists');
  }
}));

router.patch('/categories/:id/toggle', asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Category not found');
  const isActive = ['true', '1', 'on'].includes(String(req.body?.active || ''));
  const [updated] = await db
    .update(serviceCategories)
    .set({ isActive })
    .where(eq(serviceCategories.id, id))
    .returning();
  if (!updated) throw httpError(404, 'Category not found');
  res.json({ ok: true, category: updated });
}));

export default router;
