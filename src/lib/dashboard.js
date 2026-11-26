import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  bookings,
  providers,
  quoteRequests,
  quotes,
  reviews,
  serviceCategories,
  supportRequests,
  users,
} from '../db/schema.js';
import { getAllCategories } from './marketplace.js';

export async function loadDashboardData(user) {
  const categories = await getAllCategories();
  const providerRows = await db.select().from(providers).orderBy(desc(providers.createdAt));
  const provider = providerRows.find((p) => p.userId === user.id);

  if (user.role === 'admin') {
    const [allUsers, allBookings, requests, allQuotes, allReviews, support] = await Promise.all([
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(bookings).orderBy(desc(bookings.createdAt)),
      db.select().from(quoteRequests).orderBy(desc(quoteRequests.createdAt)),
      db.select().from(quotes).orderBy(desc(quotes.createdAt)),
      db.select().from(reviews).orderBy(desc(reviews.createdAt)),
      db.select().from(supportRequests).orderBy(desc(supportRequests.createdAt)),
    ]);
    return {
      provider,
      categories,
      providers: providerRows,
      bookings: allBookings,
      requests,
      quotes: allQuotes,
      reviews: allReviews,
      support,
      users: allUsers,
      customerNames: allUsers.map((u) => ({ id: u.id, name: u.name })),
    };
  }

  const support = await db
    .select()
    .from(supportRequests)
    .where(eq(supportRequests.userId, user.id))
    .orderBy(desc(supportRequests.createdAt));

  if (user.role === 'provider' && provider) {
    const [ownBookings, ownQuotes, ownReviews] = await Promise.all([
      db.select().from(bookings).where(eq(bookings.providerId, provider.id)).orderBy(desc(bookings.createdAt)),
      db.select().from(quotes).where(eq(quotes.providerId, provider.id)).orderBy(desc(quotes.createdAt)),
      db.select().from(reviews).where(eq(reviews.providerId, provider.id)).orderBy(desc(reviews.createdAt)),
    ]);
    const requestIds = ownQuotes.map((q) => q.requestId);
    const openForCategory = and(eq(quoteRequests.category, provider.category), eq(quoteRequests.status, 'Open'));
    const conditions = requestIds.length
      ? or(openForCategory, inArray(quoteRequests.id, requestIds))
      : openForCategory;
    const requests = await db
      .select()
      .from(quoteRequests)
      .where(conditions)
      .orderBy(desc(quoteRequests.createdAt));
    const customerIds = [...new Set(ownBookings.map((b) => b.customerId))];
    const customerNames = customerIds.length
      ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, customerIds))
      : [];
    return {
      provider,
      categories,
      providers: providerRows,
      bookings: ownBookings,
      requests,
      quotes: ownQuotes,
      reviews: ownReviews,
      support,
      users: [],
      customerNames,
    };
  }

  if (user.role === 'provider') {
    return { provider, categories, providers: providerRows, bookings: [], requests: [], quotes: [], reviews: [], support, users: [], customerNames: [] };
  }

  const [ownBookings, requests, ownReviews] = await Promise.all([
    db.select().from(bookings).where(eq(bookings.customerId, user.id)).orderBy(desc(bookings.createdAt)),
    db.select().from(quoteRequests).where(eq(quoteRequests.customerId, user.id)).orderBy(desc(quoteRequests.createdAt)),
    db.select().from(reviews).where(eq(reviews.customerId, user.id)).orderBy(desc(reviews.createdAt)),
  ]);
  const requestIds = requests.map((r) => r.id);
  const ownQuotes = requestIds.length
    ? await db.select().from(quotes).where(inArray(quotes.requestId, requestIds)).orderBy(desc(quotes.createdAt))
    : [];
  return {
    provider,
    categories,
    providers: providerRows,
    bookings: ownBookings,
    requests,
    quotes: ownQuotes,
    reviews: ownReviews,
    support,
    users: [],
    customerNames: [],
  };
}

export { serviceCategories };
