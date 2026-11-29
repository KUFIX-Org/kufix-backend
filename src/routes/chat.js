import { Router } from 'express';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import { bookings, chatMessages, chatThreads, providers, users } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
import {
  canAccessThread,
  findOrCreateProviderThread,
  findOrCreateSupportThread,
  getProviderForUser,
  getThreadWithMessages,
} from '../lib/community.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, parsePagination, requireValidId, val } from '../lib/http.js';

const router = Router();

async function messageViews(messages, currentUserId) {
  const senderIds = [...new Set(messages.map((message) => message.senderId))];
  const senders = senderIds.length
    ? await db.select({ id: users.id, name: users.name, role: users.role }).from(users).where(inArray(users.id, senderIds))
    : [];
  return messages.map((message) => {
    const sender = senders.find((item) => item.id === message.senderId);
    return {
      id: message.id,
      body: message.body,
      senderId: message.senderId,
      sender:
        message.senderId === currentUserId
          ? 'You'
          : sender?.role === 'admin'
          ? 'KUFIX Customer Care'
          : sender?.name || 'Participant',
      createdAt: message.createdAt,
    };
  });
}

router.get('/chat/:threadId', requireUser(), asyncHandler(async (req, res) => {
  const threadId = requireValidId(req.params.threadId, 'Thread not found');
  const result = await getThreadWithMessages(
    req.user,
    threadId,
    parsePagination(req.query, { defaultLimit: 50 })
  );
  if (!result) throw httpError(403, 'You cannot access this conversation');
  res.json({
    messages: await messageViews(result.messages, req.user.id),
    me: req.user.id,
    status: result.thread.status,
    pagination: result.pagination,
  });
}));

router.post('/chat/:threadId', requireUser(), asyncHandler(async (req, res) => {
  const threadId = requireValidId(req.params.threadId, 'Thread not found');
  const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, threadId)).limit(1);
  if (!thread || !(await canAccessThread(req.user, thread))) throw httpError(403, 'You cannot access this conversation');
  const body = val(req.body?.body);
  assert(body, 'Message cannot be empty');
  assert(body.length <= 2000, 'Message is too long (max 2000 characters)');

  const [created] = await db
    .insert(chatMessages)
    .values({ threadId, senderId: req.user.id, body })
    .returning();
  await db.update(chatThreads).set({ updatedAt: new Date(), status: 'Open' }).where(eq(chatThreads.id, threadId));
  res.status(201).json({
    ok: true,
    message: {
      id: created.id,
      body: created.body,
      senderId: req.user.id,
      sender: req.user.name,
      createdAt: created.createdAt,
    },
    me: req.user.id,
  });
}));

router.patch('/chat/:threadId/status', requireUser(), asyncHandler(async (req, res) => {
  const threadId = requireValidId(req.params.threadId, 'Thread not found');
  const status = val(req.body?.status);
  assert(['Open', 'Resolved'].includes(status), 'Invalid thread status');
  const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, threadId)).limit(1);
  if (!thread) throw httpError(404, 'Thread not found');

  const allowed = await canAccessThread(req.user, thread);
  assert(allowed && !(thread.kind === 'support' && req.user.role !== 'admin'), 'This action is not available', 403);

  const [updated] = await db
    .update(chatThreads)
    .set({ status })
    .where(eq(chatThreads.id, threadId))
    .returning();
  res.json({ ok: true, thread: updated });
}));

async function openThreadResponse(res, thread, userId) {
  let name = 'KUFIX Customer Care';
  if (thread.kind !== 'support' && thread.createdBy === thread.customerId) {
    const [provider] = await db
      .select({ name: providers.name })
      .from(providers)
      .where(eq(providers.id, thread.providerId))
      .limit(1);
    name = provider?.name || 'Professional';
  } else if (thread.kind !== 'support') {
    const [customer] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, thread.customerId))
      .limit(1);
    name = customer?.name || 'Customer';
  }
  res.json({
    ok: true,
    threadId: thread.id,
    name,
    createdBy: userId,
  });
}

async function insertOpening(userId, threadId, message) {
  const opening = val(message);
  if (!opening) return;
  await db
    .insert(chatMessages)
    .values({ threadId, senderId: userId, body: opening.slice(0, 2000) });
}

router.post('/chat/providers/:providerId', requireUser('customer'), asyncHandler(async (req, res) => {
  const providerId = requireValidId(req.params.providerId, 'Provider not found');
  const [provider] = await db.select().from(providers).where(eq(providers.id, providerId)).limit(1);
  assert(provider?.userId, 'Chat is available for real provider accounts');
  const thread = await findOrCreateProviderThread(req.user.id, providerId, `Chat with ${provider.name}`);
  await insertOpening(req.user.id, thread.id, req.body?.message);
  await openThreadResponse(res, thread, req.user.id);
}));

router.post('/chat/customers/:customerId', requireUser('provider'), asyncHandler(async (req, res) => {
  const customerId = requireValidId(req.params.customerId, 'Customer not found');
  const provider = await getProviderForUser(req.user.id);
  if (!provider) throw httpError(403, 'Complete your provider profile first');
  assert(customerId !== req.user.id, 'You cannot start a chat with yourself');
  const [customer] = await db.select().from(users).where(eq(users.id, customerId)).limit(1);
  assert(customer, 'Customer not found', 404);
  const [booking] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.providerId, provider.id), eq(bookings.customerId, customerId)))
    .limit(1);
  assert(booking, 'You can only message customers who have booked you', 403);
  const thread = await findOrCreateProviderThread(customerId, provider.id, `Chat with ${customer.name}`);
  await insertOpening(req.user.id, thread.id, req.body?.message);
  await openThreadResponse(res, thread, req.user.id);
}));

router.post('/chat/bookings/:bookingId', requireUser('provider'), asyncHandler(async (req, res) => {
  const bookingId = requireValidId(req.params.bookingId, 'Booking not found');
  const provider = await getProviderForUser(req.user.id);
  if (!provider) throw httpError(403, 'Complete your provider profile first');
  const [booking] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.providerId, provider.id)))
    .limit(1);
  if (!booking) throw httpError(404, 'Booking not found');
  const [customer] = await db.select().from(users).where(eq(users.id, booking.customerId)).limit(1);
  const thread = await findOrCreateProviderThread(
    booking.customerId,
    provider.id,
    `Chat with ${customer?.name || 'Customer'}`
  );
  await openThreadResponse(res, thread, req.user.id);
}));

router.post('/chat/support', requireUser(), asyncHandler(async (req, res) => {
  const subject = val(req.body?.subject) || 'Customer care enquiry';
  const thread = await findOrCreateSupportThread(req.user.id, subject);
  await insertOpening(req.user.id, thread.id, req.body?.message);
  await openThreadResponse(res, thread, req.user.id);
}));

export default router;
