import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  chatMessages,
  chatThreads,
  jobOffers,
  jobPosts,
  providers,
  users,
  workPosts,
} from '../db/schema.js';
import { getPostEngagement } from './social.js';

export async function getProviderForUser(userId) {
  const [provider] = await db.select().from(providers).where(eq(providers.userId, userId)).limit(1);
  return provider;
}

export async function getCommunityData(userId, role) {
  const providerRows = await db.select().from(providers);
  const provider = providerRows.find((p) => p.userId === userId);
  const [allJobs, allOffers, allWork, allThreads, allUsers, allMessages] = await Promise.all([
    db.select().from(jobPosts).orderBy(desc(jobPosts.createdAt)),
    db.select().from(jobOffers).orderBy(desc(jobOffers.createdAt)),
    db.select().from(workPosts).orderBy(desc(workPosts.createdAt)),
    db.select().from(chatThreads).orderBy(desc(chatThreads.updatedAt)),
    db.select({ id: users.id, name: users.name, role: users.role }).from(users),
    db.select().from(chatMessages).orderBy(chatMessages.createdAt),
  ]);

  const threads =
    role === 'admin'
      ? allThreads.filter((t) => t.kind === 'support')
      : allThreads.filter(
          (t) => t.createdBy === userId || t.customerId === userId || (provider && t.providerId === provider.id)
        );
  const threadIds = threads.map((t) => t.id);
  return {
    provider,
    providers: providerRows,
    users: allUsers,
    jobs: allJobs,
    offers: allOffers,
    work: allWork,
    threads,
    messages: threadIds.length ? allMessages.filter((m) => threadIds.includes(m.threadId)) : [],
  };
}

export async function getPublicCommunityData() {
  const [providerRows, allJobs, allWork, allOffers, allUsers] = await Promise.all([
    db.select().from(providers),
    db.select().from(jobPosts).orderBy(desc(jobPosts.createdAt)).limit(100),
    db
      .select()
      .from(workPosts)
      .where(eq(workPosts.visible, true))
      .orderBy(desc(workPosts.createdAt))
      .limit(100),
    db.select().from(jobOffers).orderBy(desc(jobOffers.createdAt)),
    db.select({ id: users.id, name: users.name }).from(users),
  ]);

  const [jobEngagement, workEngagement] = await Promise.all([
    getPostEngagement('job', allJobs.map((job) => job.id)),
    getPostEngagement('work', allWork.map((post) => post.id)),
  ]);

  return {
    jobs: allJobs,
    work: allWork,
    offers: allOffers,
    users: allUsers,
    providers: providerRows.map((provider) => ({ id: provider.id, name: provider.name, category: provider.category })),
    engagement: {
      job: {
        counts: Object.fromEntries(jobEngagement.counts),
        comments: Object.fromEntries(jobEngagement.comments),
      },
      work: {
        counts: Object.fromEntries(workEngagement.counts),
        comments: Object.fromEntries(workEngagement.comments),
      },
    },
  };
}

export async function canAccessThread(user, thread) {
  if (thread.createdBy === user.id || thread.customerId === user.id) return true;
  if (thread.kind === 'support' && user.role === 'admin') return true;
  if (thread.kind === 'provider' && thread.providerId) {
    const [provider] = await db.select().from(providers).where(eq(providers.id, thread.providerId)).limit(1);
    return provider?.userId === user.id;
  }
  return false;
}

export async function getThreadWithMessages(user, threadId) {
  const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, threadId)).limit(1);
  if (!thread || !(await canAccessThread(user, thread))) return null;
  const messages = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.threadId, threadId))
    .orderBy(chatMessages.createdAt);
  return { thread, messages };
}

export async function findOrCreateProviderThread(customerId, providerId, subject) {
  const [existing] = await db
    .select()
    .from(chatThreads)
    .where(
      and(
        eq(chatThreads.kind, 'provider'),
        eq(chatThreads.customerId, customerId),
        eq(chatThreads.providerId, providerId)
      )
    )
    .limit(1);
  if (existing) return existing;
  const [created] = await db
    .insert(chatThreads)
    .values({
      kind: 'provider',
      createdBy: customerId,
      customerId,
      providerId,
      subject: String(subject || '').slice(0, 180),
    })
    .returning();
  return created;
}

export async function findOrCreateSupportThread(userId, subject) {
  const [existing] = await db
    .select()
    .from(chatThreads)
    .where(
      and(eq(chatThreads.kind, 'support'), eq(chatThreads.createdBy, userId), eq(chatThreads.status, 'Open'))
    )
    .limit(1);
  if (existing) return existing;
  const [created] = await db
    .insert(chatThreads)
    .values({
      kind: 'support',
      createdBy: userId,
      customerId: userId,
      subject: String(subject || 'Customer care enquiry').slice(0, 180),
    })
    .returning();
  return created;
}

export function threadName(thread, providerRows, userRows) {
  if (thread.kind === 'support') return 'KUFIX Customer Care';
  const provider = providerRows.find((p) => p.id === thread.providerId);
  if (thread.createdBy === thread.customerId) return provider?.name || 'Professional';
  const customer = userRows.find((u) => u.id === thread.customerId);
  return customer?.name || 'Customer';
}
