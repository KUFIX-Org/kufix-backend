import { Router } from 'express';
import { and, eq, ne } from 'drizzle-orm';
import { db } from '../db/index.js';
import { bookings, jobOffers, jobPosts, workPosts } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
import { getCommunityData, getProviderForUser, getPublicCommunityData } from '../lib/community.js';
import { getCategories } from '../lib/marketplace.js';
import { savePublicUpload } from '../lib/upload.js';
import { singleImage } from '../middleware/upload.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, parsePagination, requireValidId, val } from '../lib/http.js';
import { uploadRateLimiter } from '../middleware/rate-limit.js';

const router = Router();

router.get('/public/community', asyncHandler(async (req, res) => {
  res.json(await getPublicCommunityData(parsePagination(req.query)));
}));

router.get('/community', requireUser(), asyncHandler(async (req, res) => {
  const data = await getCommunityData(req.user.id, req.user.role, parsePagination(req.query));
  res.json(data);
}));

router.post('/jobs', requireUser('customer'), asyncHandler(async (req, res) => {
  const title = val(req.body?.title);
  const category = val(req.body?.category);
  const description = val(req.body?.description);
  const location = val(req.body?.location);
  const budget = val(req.body?.budget);
  const urgency = ['Flexible', 'This week', 'Urgent'].includes(val(req.body?.urgency))
    ? val(req.body?.urgency)
    : 'Flexible';
  const categories = await getCategories();

  assert(
    title && title.length <= 160 && description && description.length <= 4000 &&
      location && location.length <= 200 && budget.length <= 60 &&
      categories.some((item) => item.name === category),
    'Please complete the job details with a valid service category'
  );

  const [created] = await db
    .insert(jobPosts)
    .values({ customerId: req.user.id, title, category, description, location, budget: budget || null, urgency })
    .returning();
  res.status(201).json({ ok: true, job: created });
}));

router.patch('/jobs/:id/close', requireUser('customer'), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Request not found');
  const [updated] = await db
    .update(jobPosts)
    .set({ status: 'Closed' })
    .where(and(eq(jobPosts.id, id), eq(jobPosts.customerId, req.user.id)))
    .returning();
  if (!updated) throw httpError(404, 'Request not found');
  res.json({ ok: true, job: updated });
}));

router.post('/jobs/:id/offers', requireUser('provider'), asyncHandler(async (req, res) => {
  const jobId = requireValidId(req.params.id, 'Request not found');
  const provider = await getProviderForUser(req.user.id);
  if (!provider) throw httpError(403, 'Complete your provider profile before offering to help');

  const price = Number(req.body?.price);
  const message = val(req.body?.message);
  assert(Number.isFinite(price) && price >= 1 && price <= 100000000 && message && message.length <= 2000, 'Add a valid price and a short message');

  const [job] = await db.select().from(jobPosts).where(eq(jobPosts.id, jobId)).limit(1);
  assert(job && job.status === 'Open' && job.category === provider.category, 'This request is not open for your service category');

  const [offer] = await db
    .insert(jobOffers)
    .values({ jobId, providerId: provider.id, price: String(price), message })
    .onConflictDoUpdate({
      target: [jobOffers.jobId, jobOffers.providerId],
      set: { price: String(price), message },
    })
    .returning();
  res.json({ ok: true, offer });
}));

router.post('/job-offers/:id/accept', requireUser('customer'), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Offer not found');
  const [offer] = await db.select().from(jobOffers).where(eq(jobOffers.id, id)).limit(1);
  if (!offer) throw httpError(404, 'Offer not found');

  const booking = await db.transaction(async (tx) => {
    const [job] = await tx
      .update(jobPosts)
      .set({ status: 'Filled' })
      .where(and(
        eq(jobPosts.id, offer.jobId),
        eq(jobPosts.customerId, req.user.id),
        eq(jobPosts.status, 'Open')
      ))
      .returning();
    if (!job) throw httpError(409, 'This request is no longer open');

    const [acceptedOffer] = await tx
      .update(jobOffers)
      .set({ status: 'Accepted' })
      .where(and(
        eq(jobOffers.id, id),
        eq(jobOffers.jobId, job.id),
        eq(jobOffers.status, 'Submitted')
      ))
      .returning();
    if (!acceptedOffer) throw httpError(409, 'This offer is no longer available');

    await tx
      .update(jobOffers)
      .set({ status: 'Declined' })
      .where(and(eq(jobOffers.jobId, job.id), ne(jobOffers.id, id)));
    const [created] = await tx
      .insert(bookings)
      .values({
        customerId: req.user.id,
        providerId: offer.providerId,
        service: job.category,
        description: `${job.title}\n\n${job.description}`,
        date: 'To be arranged',
        time: 'To be arranged',
        location: job.location,
        instructions: `Accepted job-board offer: ₦${acceptedOffer.price}. ${acceptedOffer.message}`,
        status: 'Pending',
      })
      .returning();
    return created;
  });

  res.json({ ok: true, booking });
}));

router.post('/work-posts', uploadRateLimiter, requireUser('provider'), singleImage, asyncHandler(async (req, res) => {
  const provider = await getProviderForUser(req.user.id);
  if (!provider) throw httpError(403, 'Complete your provider profile first');

  const title = val(req.body?.title);
  const description = val(req.body?.description);
  const location = val(req.body?.location);
  const completedOn = val(req.body?.completedOn);
  assert(
    title && title.length <= 160 && description && description.length <= 3000 &&
      location && location.length <= 200 && /^\d{4}-\d{2}-\d{2}$/.test(completedOn),
    'Please complete the job-done details'
  );

  let bookingId = null;
  const rawBookingId = val(req.body?.bookingId);
  if (rawBookingId) {
    bookingId = requireValidId(rawBookingId, 'Booking not found');
    const [booking] = await db
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, bookingId), eq(bookings.providerId, provider.id)))
      .limit(1);
    assert(booking && booking.status === 'Completed', 'Only completed bookings can be linked to a finished job post');
  }

  let imageUrl = null;
  if (req.file) {
    const uploaded = await savePublicUpload(req.file, 'work');
    assert(!uploaded.error, uploaded.error || 'Unable to save image');
    imageUrl = uploaded.url;
  }

  const [created] = await db
    .insert(workPosts)
    .values({
      providerId: provider.id,
      bookingId,
      title,
      category: provider.category,
      description,
      location,
      completedOn,
      imageUrl,
    })
    .returning();
  res.status(201).json({ ok: true, post: created });
}));

router.patch('/work-posts/:id/hide', requireUser(), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Post not found');
  const [post] = await db.select().from(workPosts).where(eq(workPosts.id, id)).limit(1);
  if (!post) throw httpError(404, 'Post not found');

  if (req.user.role !== 'admin') {
    const provider = await getProviderForUser(req.user.id);
    assert(provider && provider.id === post.providerId, 'You can only change your own posts', 403);
  }

  const [updated] = await db
    .update(workPosts)
    .set({ visible: false })
    .where(eq(workPosts.id, id))
    .returning();
  res.json({ ok: true, post: updated });
}));

export default router;
