import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import { bookings, chatMessages, chatThreads, jobPosts, providers, users } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
import {
  canAccessThread,
  findOrCreateProviderThread,
  findOrCreateSupportThread,
  getProviderForUser,
  getThreadWithMessages,
} from '../lib/community.js';
import { validateDocumentFile } from '../lib/verification.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { singleAttachment } from '../middleware/upload.js';
import { assert, parsePagination, requireValidId, val } from '../lib/http.js';

const router = Router();
const CHAT_UPLOAD_ROOT = process.env.CHAT_UPLOAD_ROOT || path.join(process.cwd(), 'uploads', 'private', 'chat');
const ALLOWED_METADATA_TYPES = new Set(['location', 'booking', 'quote', 'job', 'review_request']);

function parseChatMetadata(raw) {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw httpError(400, 'Invalid shared detail payload');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw httpError(400, 'Invalid shared detail payload');
  }
  const type = val(parsed.type);
  assert(ALLOWED_METADATA_TYPES.has(type), 'Unsupported shared detail type');
  return {
    type,
    refId: val(parsed.refId) || null,
    title: val(parsed.title)?.slice(0, 160) || '',
    summary: val(parsed.summary)?.slice(0, 500) || '',
    area: val(parsed.area)?.slice(0, 200) || '',
    amount: parsed.amount != null ? String(parsed.amount).slice(0, 40) : null,
    workPostId: val(parsed.workPostId) || null,
  };
}

function formatMessageView(message, sender, currentUserId) {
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
    attachmentUrl: message.attachmentPath ? `/api/chat/${message.threadId}/attachments/${message.id}` : null,
    attachmentName: message.attachmentName || null,
    attachmentType: message.attachmentType || null,
    metadata: message.metadata || null,
    createdAt: message.createdAt,
  };
}

async function messageViews(messages, currentUserId) {
  const senderIds = [...new Set(messages.map((message) => message.senderId))];
  const senders = senderIds.length
    ? await db.select({ id: users.id, name: users.name, role: users.role }).from(users).where(inArray(users.id, senderIds))
    : [];
  return messages.map((message) => {
    const sender = senders.find((item) => item.id === message.senderId);
    return formatMessageView(message, sender, currentUserId);
  });
}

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

async function startProviderChat(req, res, rawProviderId) {
  const providerId = requireValidId(rawProviderId, 'Provider not found');
  const [provider] = await db.select().from(providers).where(eq(providers.id, providerId)).limit(1);
  assert(provider?.userId, 'Chat is available for real provider accounts');
  const thread = await findOrCreateProviderThread(req.user.id, providerId, `Chat with ${provider.name}`);
  await insertOpening(req.user.id, thread.id, req.body?.message);
  await openThreadResponse(res, thread, req.user.id);
}

router.post('/chat/providers', requireUser('customer'), asyncHandler(async (req, res) => {
  await startProviderChat(req, res, req.body?.providerId);
}));

router.post('/chat/providers/:providerId', requireUser('customer'), asyncHandler(async (req, res) => {
  await startProviderChat(req, res, req.params.providerId);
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

router.post('/chat/job-posts/:jobId', requireUser('provider'), asyncHandler(async (req, res) => {
  const jobId = requireValidId(req.params.jobId, 'Job request not found');
  const provider = await getProviderForUser(req.user.id);
  if (!provider) throw httpError(403, 'Complete your provider profile first');
  const [job] = await db.select().from(jobPosts).where(eq(jobPosts.id, jobId)).limit(1);
  if (!job) throw httpError(404, 'Job request not found');
  assert(job.customerId !== req.user.id, 'You cannot start a chat with yourself');

  const [customer] = await db.select().from(users).where(eq(users.id, job.customerId)).limit(1);
  const thread = await findOrCreateProviderThread(
    job.customerId,
    provider.id,
    `Chat with ${customer?.name || 'Customer'}`
  );
  const opening = val(req.body?.message) || `Hi! I saw your "${job.title}" request and would like to discuss how I can help.`;
  await db.insert(chatMessages).values({
    threadId: thread.id,
    senderId: req.user.id,
    body: opening.slice(0, 2000),
    metadata: {
      type: 'job',
      refId: job.id,
      title: job.title,
      summary: `${job.category} · ${job.urgency}`,
      area: job.location,
    },
  });
  await db.update(chatThreads).set({ updatedAt: new Date(), status: 'Open' }).where(eq(chatThreads.id, thread.id));
  await openThreadResponse(res, thread, req.user.id);
}));

router.post('/chat/support', requireUser(), asyncHandler(async (req, res) => {
  const subject = val(req.body?.subject) || 'Customer care enquiry';
  const thread = await findOrCreateSupportThread(req.user.id, subject);
  await insertOpening(req.user.id, thread.id, req.body?.message);
  await openThreadResponse(res, thread, req.user.id);
}));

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

router.post('/chat/:threadId', requireUser(), singleAttachment, asyncHandler(async (req, res) => {
  const threadId = requireValidId(req.params.threadId, 'Thread not found');
  const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, threadId)).limit(1);
  if (!thread || !(await canAccessThread(req.user, thread))) throw httpError(403, 'You cannot access this conversation');

  const body = val(req.body?.body) || '';
  const metadata = parseChatMetadata(req.body?.metadata);
  assert(body.length <= 2000, 'Message is too long (max 2000 characters)');

  let attachmentName = null;
  let attachmentPath = null;
  let attachmentType = null;

  if (req.file) {
    const validationError = validateDocumentFile(
      req.file.originalname,
      req.file.size,
      req.file.mimetype,
      req.file.buffer
    );
    assert(!validationError, validationError || 'Invalid attachment');
    const ext = String(req.file.originalname || '').includes('.')
      ? String(req.file.originalname).split('.').pop().toLowerCase().slice(0, 10)
      : 'bin';
    const stored = `${crypto.randomUUID()}.${ext}`;
    await fs.mkdir(CHAT_UPLOAD_ROOT, { recursive: true });
    await fs.writeFile(path.join(CHAT_UPLOAD_ROOT, stored), req.file.buffer);
    attachmentName = String(req.file.originalname || 'attachment').slice(0, 255);
    attachmentPath = stored;
    attachmentType = req.file.mimetype || 'application/octet-stream';
  }

  assert(body || attachmentPath || metadata, 'Message cannot be empty');

  const [created] = await db
    .insert(chatMessages)
    .values({
      threadId,
      senderId: req.user.id,
      body,
      attachmentName,
      attachmentPath,
      attachmentType,
      metadata,
    })
    .returning();
  await db.update(chatThreads).set({ updatedAt: new Date(), status: 'Open' }).where(eq(chatThreads.id, threadId));
  res.status(201).json({
    ok: true,
    message: formatMessageView(created, req.user, req.user.id),
    me: req.user.id,
  });
}));

router.get('/chat/:threadId/attachments/:messageId', requireUser(), asyncHandler(async (req, res) => {
  const threadId = requireValidId(req.params.threadId, 'Thread not found');
  const messageId = requireValidId(req.params.messageId, 'Attachment not found');
  const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, threadId)).limit(1);
  if (!thread || !(await canAccessThread(req.user, thread))) throw httpError(403, 'You cannot access this attachment');

  const [message] = await db
    .select()
    .from(chatMessages)
    .where(and(eq(chatMessages.id, messageId), eq(chatMessages.threadId, threadId)))
    .limit(1);
  if (!message?.attachmentPath) throw httpError(404, 'Attachment not found');

  const file = await fs.readFile(path.join(CHAT_UPLOAD_ROOT, message.attachmentPath)).catch(() => null);
  if (!file) throw httpError(404, 'Attachment file is missing');

  res.setHeader('Content-Type', message.attachmentType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(message.attachmentName || 'attachment')}"`);
  res.send(file);
}));

router.patch('/chat/:threadId/status', requireUser(), asyncHandler(async (req, res) => {
  const threadId = requireValidId(req.params.threadId, 'Thread not found');
  const status = val(req.body?.status);
  assert(['Open', 'Resolved'].includes(status), 'Invalid thread status');
  const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, threadId)).limit(1);
  if (!thread) throw httpError(404, 'Thread not found');

  const allowed =
    thread.createdBy === req.user.id || thread.customerId === req.user.id || req.user.role === 'admin';
  assert(allowed && !(thread.kind === 'support' && req.user.role !== 'admin'), 'This action is not available', 403);

  const [updated] = await db
    .update(chatThreads)
    .set({ status })
    .where(eq(chatThreads.id, threadId))
    .returning();
  res.json({ ok: true, thread: updated });
}));

export default router;
