import { Router } from 'express';
import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { banks, reviews } from '../db/schema.js';
import { getAllCategories, getProvider, getProviders, servicesOfferedList } from '../lib/marketplace.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, paginate, parsePagination, requireValidId, val } from '../lib/http.js';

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
  const category = val(req.query.category);
  const location = val(req.query.location);
  const availability = val(req.query.availability).toLowerCase();
  const verified = val(req.query.verified).toLowerCase();
  assert(category.length <= 100 && location.length <= 120, 'Search filters are too long');
  assert(
    !availability || ['all', 'yes', 'available', 'true', '1', 'no', 'unavailable', 'false', '0'].includes(availability),
    'Invalid availability filter'
  );
  assert(
    !verified || ['yes', 'true', 'checked', '1', 'no', 'false', '0'].includes(verified),
    'Invalid verification filter'
  );
  const result = await getProviders(
    { category, location, availability, verified },
    parsePagination(req.query)
  );
  res.json({ providers: result.items, pagination: result.pagination });
}));

router.get('/reviews', asyncHandler(async (req, res) => {
  const result = await paginate(
    db
    .select({
      id: reviews.id,
      providerId: reviews.providerId,
      rating: reviews.rating,
      comment: reviews.comment,
      createdAt: reviews.createdAt,
    })
    .from(reviews)
    .where(eq(reviews.hidden, false))
    .orderBy(desc(reviews.createdAt), desc(reviews.id)),
    parsePagination(req.query)
  );
  res.json({ reviews: result.items, pagination: result.pagination });
}));

router.get('/providers/:id', asyncHandler(async (req, res) => {
  const provider = await getProvider(requireValidId(req.params.id, 'Provider not found'));
  if (!provider) throw httpError(404, 'Provider not found');
  res.json({
    provider: {
      id: provider.id,
      name: provider.name,
      category: provider.category,
      location: provider.location,
      area: provider.area,
      bio: provider.bio,
      experience: provider.experience,
      avatar: provider.avatar,
      verification: provider.verification,
      available: provider.available,
      servicesOffered: provider.servicesOffered,
      services: servicesOfferedList(provider),
    },
  });
}));

router.get('/providers/:id/reviews', asyncHandler(async (req, res) => {
  const providerId = requireValidId(req.params.id, 'Provider not found');
  const provider = await getProvider(providerId);
  if (!provider) throw httpError(404, 'Provider not found');
  const result = await paginate(
    db
    .select({
      id: reviews.id,
      providerId: reviews.providerId,
      rating: reviews.rating,
      comment: reviews.comment,
      createdAt: reviews.createdAt,
    })
    .from(reviews)
    .where(and(eq(reviews.providerId, providerId), eq(reviews.hidden, false)))
    .orderBy(desc(reviews.createdAt), desc(reviews.id)),
    parsePagination(req.query)
  );
  res.json({ reviews: result.items, pagination: result.pagination });
}));

export default router;
