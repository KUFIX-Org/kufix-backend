import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { banks, reviews } from '../db/schema.js';
import { getAllCategories, getProvider, getProviders, servicesOfferedList } from '../lib/marketplace.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { requireValidId, val } from '../lib/http.js';

const router = Router();

router.get('/categories', asyncHandler(async (req, res) => {
  const categories = (await getAllCategories()).filter((category) => category.isActive);
  res.json({ categories });
}));

router.get('/banks', asyncHandler(async (req, res) => {
  const rows = await db
    .select({ code: banks.code, name: banks.name })
    .from(banks)
    .where(eq(banks.isActive, true))
    .orderBy(asc(banks.name));
  res.json({ source: 'database', banks: rows });
}));

router.get('/providers', asyncHandler(async (req, res) => {
  const providers = await getProviders({
    category: val(req.query.category),
    location: val(req.query.location),
    availability: val(req.query.availability),
    verified: val(req.query.verified),
  });
  res.json({ providers });
}));

router.get('/reviews', asyncHandler(async (req, res) => {
  const rows = await db
    .select()
    .from(reviews)
    .where(eq(reviews.hidden, false))
    .orderBy(desc(reviews.createdAt))
    .limit(500);
  res.json({ reviews: rows });
}));

router.get('/providers/:id', asyncHandler(async (req, res) => {
  const provider = await getProvider(requireValidId(req.params.id, 'Provider not found'));
  if (!provider) throw httpError(404, 'Provider not found');
  res.json({
    provider: { ...provider, services: servicesOfferedList(provider) },
  });
}));

router.get('/providers/:id/reviews', asyncHandler(async (req, res) => {
  const providerId = requireValidId(req.params.id, 'Provider not found');
  const provider = await getProvider(providerId);
  if (!provider) throw httpError(404, 'Provider not found');
  const rows = await db
    .select()
    .from(reviews)
    .where(and(eq(reviews.providerId, providerId), eq(reviews.hidden, false)))
    .orderBy(desc(reviews.createdAt))
    .limit(50);
  res.json({ reviews: rows });
}));

export default router;
