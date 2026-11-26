import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { bookings, chatMessages, providers, reviews } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
import {
  holdBookingEscrow,
  refundEscrow,
  releaseEscrow,
} from '../lib/wallet.js';
import { findOrCreateProviderThread } from '../lib/community.js';
import { getProvider } from '../lib/marketplace.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, requireValidId, val } from '../lib/http.js';

const router = Router();
const VALID_STATUSES = ['Accepted', 'Rejected', 'In Progress', 'Completed', 'Cancelled'];

router.post('/bookings', requireUser('customer'), asyncHandler(async (req, res) => {
  const providerId = requireValidId(req.body?.providerId, 'Provider not found');
  const provider = await getProvider(providerId);
  if (!provider) throw httpError(404, 'Provider not found');

  const service = val(req.body?.service);
  const description = val(req.body?.description);
  const date = val(req.body?.date);
  const time = val(req.body?.time);
  const location = val(req.body?.location);
  const budget = val(req.body?.budget) || val(req.body?.price);
  assert(service && description && date && time && location, 'Please complete all required fields');

  const [created] = await db
    .insert(bookings)
    .values({
      customerId: req.user.id,
      providerId,
      service,
      description,
      date,
      time,
      location,
      instructions: val(req.body?.instructions) || null,
      price: budget && Number(budget) >= 100 ? String(Number(budget)) : null,
      status: 'Pending',
      paymentStatus: 'Unpaid',
    })
    .returning();

  if (provider.userId) {
    try {
      const thread = await findOrCreateProviderThread(
        req.user.id,
        providerId,
        `Quote Request · ${service}`
      );
      await db.insert(chatMessages).values({
        threadId: thread.id,
        senderId: req.user.id,
        body: `Hello! I have requested a quotation for ${service} in ${location} (${date} at ${time}). Description: "${description}". Looking forward to your quotation.`,
      });
    } catch {
      // Chat is best-effort; the booking itself must still succeed.
    }
  }

  res.status(201).json({ ok: true, booking: created });
}));

router.patch('/bookings/:id/status', requireUser(), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Booking not found');
  const status = val(req.body?.status);
  assert(VALID_STATUSES.includes(status), 'Invalid booking status');

  const [booking] = await db.select().from(bookings).where(eq(bookings.id, id)).limit(1);
  if (!booking) throw httpError(404, 'Booking not found');

  if (req.user.role === 'provider') {
    const [provider] = await db
      .select()
      .from(providers)
      .where(and(eq(providers.id, booking.providerId), eq(providers.userId, req.user.id)))
      .limit(1);
    const allowed = {
      Pending: ['Accepted', 'Rejected'],
      Accepted: ['In Progress'],
      'In Progress': ['Completed'],
    };
    assert(provider && allowed[booking.status]?.includes(status), 'This status change is not allowed', 403);
  } else if (req.user.role === 'customer') {
    const allowed =
      booking.customerId === req.user.id &&
      ((status === 'Cancelled' && ['Pending', 'Accepted', 'Rescheduled', 'In Progress'].includes(booking.status)) ||
        (status === 'Accepted' && booking.status === 'Rescheduled'));
    assert(allowed, 'This status change is not allowed', 403);
  } else if (req.user.role !== 'admin') {
    throw httpError(403, 'This action is not available for your account');
  }

  if (['Rejected', 'Cancelled'].includes(status) && booking.paymentStatus === 'Held') {
    const refund = await refundEscrow(id);
    assert(refund, 'Unable to refund the held payment');
  }

  const updates = { status };
  if (status === 'Accepted' && req.user.role === 'provider') {
    const quotePrice = val(req.body?.price);
    if (quotePrice && Number(quotePrice) >= 100) updates.price = String(Number(quotePrice));
  }
  if (status === 'Completed') updates.providerConfirmed = true;

  const [updated] = await db.update(bookings).set(updates).where(eq(bookings.id, id)).returning();
  res.json({ ok: true, booking: updated });
}));

router.patch('/bookings/:id/reschedule', requireUser('provider'), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Booking not found');
  const date = val(req.body?.date);
  const time = val(req.body?.time);
  assert(/^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time), 'Provide a valid date and time');

  const [provider] = await db.select().from(providers).where(eq(providers.userId, req.user.id)).limit(1);
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, id)).limit(1);
  assert(
    provider && booking && booking.providerId === provider.id &&
      ['Pending', 'Accepted', 'Rescheduled'].includes(booking.status),
    'This request cannot be rescheduled'
  );

  const [updated] = await db
    .update(bookings)
    .set({ date, time, status: 'Rescheduled' })
    .where(eq(bookings.id, id))
    .returning();
  res.json({ ok: true, booking: updated });
}));

router.post('/bookings/:id/dispute', requireUser('customer'), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Booking not found');
  const [booking] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, id), eq(bookings.customerId, req.user.id)))
    .limit(1);
  if (!booking) throw httpError(404, 'Booking not found');
  const [updated] = await db.update(bookings).set({ status: 'Disputed' }).where(eq(bookings.id, id)).returning();
  res.json({ ok: true, booking: updated });
}));

router.post('/bookings/:id/pay-escrow', requireUser('customer'), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Booking not found');
  const [booking] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, id), eq(bookings.customerId, req.user.id)))
    .limit(1);
  if (!booking) throw httpError(404, 'Booking not found');
  assert(booking.paymentStatus !== 'Held', 'Payment for this booking is already held in escrow');

  const amount = Number(booking.price);
  assert(amount >= 100, 'The quotation price is not set yet');
  const hold = await holdBookingEscrow(id, req.user.id, amount);
  assert(hold.ok, hold.reason || 'Unable to hold payment in escrow');
  res.json({ ok: true, message: 'Payment held securely in escrow.' });
}));

router.post('/bookings/:id/confirm', requireUser('customer'), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Booking not found');
  const [booking] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, id), eq(bookings.customerId, req.user.id)))
    .limit(1);
  if (!booking) throw httpError(404, 'Booking not found');
  assert(booking.status === 'Completed', 'This booking is not complete yet');
  assert(booking.providerConfirmed, 'Waiting for the provider to confirm the work is complete');

  if (!booking.customerConfirmed) {
    await db.update(bookings).set({ customerConfirmed: true }).where(eq(bookings.id, id));
  }
  if (booking.paymentStatus === 'Held' && Number(booking.price) > 0) {
    await releaseEscrow(id);
  }
  res.json({ ok: true, message: 'Job confirmed. Funds have been released to the provider.' });
}));

router.post('/bookings/:id/reviews', requireUser('customer'), asyncHandler(async (req, res) => {
  const bookingId = requireValidId(req.params.id, 'Booking not found');
  const rating = Number(req.body?.rating);
  const comment = val(req.body?.comment);
  const [booking] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.customerId, req.user.id)))
    .limit(1);

  assert(
    booking && booking.status === 'Completed' && rating >= 1 && rating <= 5 && comment,
    'Only completed bookings can be reviewed'
  );

  const [created] = await db
    .insert(reviews)
    .values({
      bookingId,
      customerId: req.user.id,
      providerId: booking.providerId,
      rating,
      comment,
    })
    .onConflictDoNothing()
    .returning();

  res.json({ ok: true, review: created || null });
}));

export default router;
