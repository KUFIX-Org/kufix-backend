import { and, count, desc, eq, inArray, or } from 'drizzle-orm';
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
import { paginate } from './http.js';

export async function getProviderForUser(userId) {
  const [provider] = await db.select().from(providers).where(eq(providers.userId, userId)).limit(1);
  return provider;
}

export async function getCommunityData(userId, role, pagination) {
  const provider = role === 'provider' ? await getProviderForUser(userId) : null;
  const providerFields = {
    id: providers.id,
    name: providers.name,
    category: providers.category,
    location: providers.location,
    area: providers.area,
    bio: providers.bio,
    experience: providers.experience,
    avatar: providers.avatar,
    verification: providers.verification,
    available: providers.available,
    servicesOffered: providers.servicesOffered,
  };

  let jobQuery = db.select().from(jobPosts);
  let offerQuery = db.select().from(jobOffers);
  let workQuery = db.select().from(workPosts);
  let threadQuery = db.select().from(chatThreads);
  const providerQuery = db.select(providerFields).from(providers);
  let includeOffers = true;

  if (role === 'provider') {
    jobQuery = jobQuery.where(eq(jobPosts.status, 'Open'));
    if (provider) {
      offerQuery = offerQuery.where(eq(jobOffers.providerId, provider.id));
      workQuery = workQuery.where(or(eq(workPosts.visible, true), eq(workPosts.providerId, provider.id)));
      threadQuery = threadQuery.where(or(
        eq(chatThreads.createdBy, userId),
        eq(chatThreads.providerId, provider.id)
      ));
    } else {
      includeOffers = false;
      workQuery = workQuery.where(eq(workPosts.visible, true));
      threadQuery = threadQuery.where(eq(chatThreads.createdBy, userId));
    }
  } else if (role === 'customer') {
    jobQuery = jobQuery.where(eq(jobPosts.customerId, userId));
    offerQuery = offerQuery.where(inArray(
      jobOffers.jobId,
      db.select({ id: jobPosts.id }).from(jobPosts).where(eq(jobPosts.customerId, userId))
    ));
    workQuery = workQuery.where(eq(workPosts.visible, true));
    threadQuery = threadQuery.where(or(eq(chatThreads.createdBy, userId), eq(chatThreads.customerId, userId)));
  } else {
    threadQuery = threadQuery.where(eq(chatThreads.kind, 'support'));
  }

  const [jobPage, offerPage, workPage, threadPage, providerPage] = await Promise.all([
    paginate(jobQuery.orderBy(desc(jobPosts.createdAt), desc(jobPosts.id)), pagination),
    includeOffers
      ? paginate(offerQuery.orderBy(desc(jobOffers.createdAt), desc(jobOffers.id)), pagination)
      : Promise.resolve({ items: [], pagination: { ...pagination, hasNextPage: false } }),
    paginate(workQuery.orderBy(desc(workPosts.createdAt), desc(workPosts.id)), pagination),
    paginate(threadQuery.orderBy(desc(chatThreads.updatedAt), desc(chatThreads.id)), pagination),
    paginate(providerQuery.orderBy(desc(providers.createdAt), desc(providers.id)), pagination),
  ]);
  const threadIds = threadPage.items.map((thread) => thread.id);
  const participantIds = new Set([
    ...jobPage.items.map((job) => job.customerId),
    ...threadPage.items.flatMap((thread) => [thread.createdBy, thread.customerId].filter(Boolean)),
  ]);

  const [userRows, messages] = await Promise.all([
    participantIds.size
      ? db
            .select({ id: users.id, name: users.name, role: users.role })
            .from(users)
            .where(inArray(users.id, [...participantIds]))
            .orderBy(users.name)
      : [],
    threadIds.length
      ? db
          .select({
            id: chatMessages.id,
            threadId: chatMessages.threadId,
            senderId: chatMessages.senderId,
            body: chatMessages.body,
            createdAt: chatMessages.createdAt,
          })
          .from(chatMessages)
          .where(inArray(chatMessages.threadId, threadIds))
          .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
          .limit(Math.min(pagination.limit * 5, 500))
      : [],
  ]);

  return {
    provider,
    providers: providerPage.items,
    users: userRows,
    jobs: jobPage.items,
    offers: offerPage.items,
    work: workPage.items,
    threads: threadPage.items,
    messages: messages.reverse(),
    pagination: {
      jobs: jobPage.pagination,
      offers: offerPage.pagination,
      work: workPage.pagination,
      threads: threadPage.pagination,
      providers: providerPage.pagination,
    },
  };
}

export async function getPublicCommunityData(pagination) {
  const [jobs, work] = await Promise.all([
    paginate(
      db
        .select({
          id: jobPosts.id,
          title: jobPosts.title,
          category: jobPosts.category,
          description: jobPosts.description,
          location: jobPosts.location,
          budget: jobPosts.budget,
          urgency: jobPosts.urgency,
          status: jobPosts.status,
          createdAt: jobPosts.createdAt,
          customerName: users.name,
        })
        .from(jobPosts)
        .leftJoin(users, eq(users.id, jobPosts.customerId))
        .where(eq(jobPosts.status, 'Open'))
        .orderBy(desc(jobPosts.createdAt), desc(jobPosts.id)),
      pagination
    ),
    paginate(
      db
        .select({
          id: workPosts.id,
          providerId: workPosts.providerId,
          title: workPosts.title,
          category: workPosts.category,
          description: workPosts.description,
          location: workPosts.location,
          completedOn: workPosts.completedOn,
          imageUrl: workPosts.imageUrl,
          createdAt: workPosts.createdAt,
          providerName: providers.name,
        })
        .from(workPosts)
        .innerJoin(providers, eq(providers.id, workPosts.providerId))
        .where(eq(workPosts.visible, true))
        .orderBy(desc(workPosts.createdAt), desc(workPosts.id)),
      pagination
    ),
  ]);

  const jobIds = jobs.items.map((job) => job.id);
  const [offerCountRows, jobEngagement, workEngagement] = await Promise.all([
    jobIds.length
      ? db
          .select({ jobId: jobOffers.jobId, count: count() })
          .from(jobOffers)
          .where(inArray(jobOffers.jobId, jobIds))
          .groupBy(jobOffers.jobId)
      : [],
    getPostEngagement('job', jobIds),
    getPostEngagement('work', work.items.map((post) => post.id)),
  ]);
  const offerCounts = new Map(offerCountRows.map((row) => [row.jobId, Number(row.count)]));

  return {
    jobs: jobs.items.map((job) => ({
      ...job,
      customerName: job.customerName || 'Customer',
      offerCount: offerCounts.get(job.id) || 0,
    })),
    work: work.items,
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
    pagination: {
      jobs: jobs.pagination,
      work: work.pagination,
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

export async function getThreadWithMessages(user, threadId, pagination) {
  const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, threadId)).limit(1);
  if (!thread || !(await canAccessThread(user, thread))) return null;
  const result = await paginate(
    db
      .select({
        id: chatMessages.id,
        threadId: chatMessages.threadId,
        senderId: chatMessages.senderId,
        body: chatMessages.body,
        createdAt: chatMessages.createdAt,
      })
      .from(chatMessages)
      .where(eq(chatMessages.threadId, threadId))
      .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id)),
    pagination
  );
  return { thread, messages: result.items.reverse(), pagination: result.pagination };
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
