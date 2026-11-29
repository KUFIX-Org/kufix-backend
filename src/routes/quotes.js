import { Router } from 'express';
import { and, eq, ne } from 'drizzle-orm';
import { db } from '../db/index.js';
import { bookings, providers, quoteRequests, quotes } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
import { getOrCreateWallet, holdBookingEscrow } from '../lib/wallet.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, requireValidId, val } from '../lib/http.js';

const router = Router();

router.post('/quote-requests', requireUser('customer'), asyncHandler(async (req, res) => {
  const category = val(req.body?.category);
  const description = val(req.body?.description);
  const location = val(req.body?.location);
  assert(
    category && category.length <= 100 &&
      description && description.length <= 4000 &&
      location && location.length <= 255,
    'Please complete all required fields with valid lengths'
  );
  const [created] = await db
    .insert(quoteRequests)
    .values({ customerId: req.user.id, category, description, location })
    .returning();
  res.status(201).json({ ok: true, request: created });
}));

router.delete('/quote-requests/:id', requireUser('customer'), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Request not found');
  const [request] = await db
    .select()
    .from(quoteRequests)
    .where(and(eq(quoteRequests.id, id), eq(quoteRequests.customerId, req.user.id)))
    .limit(1);
  if (!request) throw httpError(404, 'Request not found');
  assert(request.status === 'Open', 'Only open requests can be cancelled');
  const [updated] = await db
    .update(quoteRequests)
    .set({ status: 'Cancelled' })
    .where(eq(quoteRequests.id, id))
    .returning();
  res.json({ ok: true, request: updated });
}));

router.post('/quote-requests/:id/quotes', requireUser('provider'), asyncHandler(async (req, res) => {
  const requestId = requireValidId(req.params.id, 'Request not found');
  const [provider] = await db
    .select()
    .from(providers)
    .where(eq(providers.userId, req.user.id))
    .limit(1);
  if (!provider) throw httpError(403, 'Complete your provider profile first');

  const price = Number(req.body?.price);
  const details = val(req.body?.details);
  const duration = val(req.body?.duration);
  const [request] = await db.select().from(quoteRequests).where(eq(quoteRequests.id, requestId)).limit(1);
  assert(
    request && request.status === 'Open' && request.category === provider.category &&
      Number.isFinite(price) && price >= 1 && price <= 100000000 &&
      details && details.length <= 4000 && duration.length <= 100,
    'This request is not open for your service category'
  );

  const [quote] = await db
    .insert(quotes)
    .values({
      requestId,
      providerId: provider.id,
      price: String(price),
      details,
      duration: duration || null,
    })
    .onConflictDoUpdate({
      target: [quotes.requestId, quotes.providerId],
      set: { price: String(price), details, duration: duration || null },
    })
    .returning();
  res.json({ ok: true, quote });
}));

router.post('/quotes/:id/accept', requireUser('customer'), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Quote not found');
  const [quote] = await db.select().from(quotes).where(eq(quotes.id, id)).limit(1);
  if (!quote) throw httpError(404, 'Quote not found');

  const [request] = await db
    .select()
    .from(quoteRequests)
    .where(and(eq(quoteRequests.id, quote.requestId), eq(quoteRequests.customerId, req.user.id)))
    .limit(1);
  assert(request && request.status === 'Open', 'This quote is no longer available');

  const amount = Number(quote.price);
  const wallet = await getOrCreateWallet(req.user.id);
  assert(
    Number(wallet.balance) >= amount,
    'Not enough wallet balance. Add funds to your wallet first.'
  );

  const accepted = await db.transaction(async (tx) => {
    const changed = await tx
      .update(quoteRequests)
      .set({ status: 'Accepted' })
      .where(and(eq(quoteRequests.id, request.id), eq(quoteRequests.status, 'Open')))
      .returning({ id: quoteRequests.id });
    if (!changed.length) return null;

    await tx.update(quotes).set({ status: 'Accepted' }).where(eq(quotes.id, id));
    await tx
      .update(quotes)
      .set({ status: 'Rejected' })
      .where(and(eq(quotes.requestId, request.id), ne(quotes.id, id)));

    const [booking] = await tx
      .insert(bookings)
      .values({
        customerId: req.user.id,
        providerId: quote.providerId,
        service: request.category,
        description: request.description,
        date: 'To be arranged',
        time: 'To be arranged',
        location: request.location,
        instructions: `Accepted quote: ₦${quote.price}. ${quote.details}`,
        status: 'Pending',
        price: String(amount),
      })
      .returning();
    return booking;
  });

  if (!accepted) throw httpError(409, 'This quote was already accepted');

  const hold = await holdBookingEscrow(accepted.id, req.user.id, amount);
  if (!hold.ok) {
    await db.delete(bookings).where(eq(bookings.id, accepted.id));
    await db.update(quotes).set({ status: 'Submitted' }).where(eq(quotes.id, id));
    await db.update(quoteRequests).set({ status: 'Open' }).where(eq(quoteRequests.id, request.id));
    throw httpError(400, hold.reason || 'Unable to hold payment');
  }

  res.json({ ok: true, booking: accepted, message: 'Quote accepted. Payment held in escrow.' });
}));

export default router;
