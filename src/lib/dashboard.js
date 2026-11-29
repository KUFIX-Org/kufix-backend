import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { db } from '../db/index.js';
import {
  bookings,
  providers,
  quoteRequests,
  quotes,
  reviews,
  supportRequests,
  users,
} from '../db/schema.js';
import { getAllCategories } from './marketplace.js';
import { paginate } from './http.js';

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

export async function loadDashboardData(user, pagination) {
  const [categories, provider, providerPage] = await Promise.all([
    getAllCategories(),
    user.role === 'provider'
      ? db.select(providerFields).from(providers).where(eq(providers.userId, user.id)).limit(1).then((rows) => rows[0])
      : null,
    paginate(
      db
        .select(providerFields)
        .from(providers)
        .orderBy(desc(providers.createdAt), desc(providers.id)),
      pagination
    ),
  ]);
  const providersPage = providerPage.items;

  if (user.role === 'admin') {
    const [userPage, bookingPage, requestPage, quotePage, reviewPage, supportPage] = await Promise.all([
      paginate(
        db
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            phone: users.phone,
            role: users.role,
            location: users.location,
            isSuspended: users.isSuspended,
            createdAt: users.createdAt,
          })
          .from(users)
          .orderBy(desc(users.createdAt), desc(users.id)),
        pagination
      ),
      paginate(db.select().from(bookings).orderBy(desc(bookings.createdAt), desc(bookings.id)), pagination),
      paginate(db.select().from(quoteRequests).orderBy(desc(quoteRequests.createdAt), desc(quoteRequests.id)), pagination),
      paginate(db.select().from(quotes).orderBy(desc(quotes.createdAt), desc(quotes.id)), pagination),
      paginate(db.select().from(reviews).orderBy(desc(reviews.createdAt), desc(reviews.id)), pagination),
      paginate(db.select().from(supportRequests).orderBy(desc(supportRequests.createdAt), desc(supportRequests.id)), pagination),
    ]);
    return {
      provider,
      categories,
      providers: providersPage,
      bookings: bookingPage.items,
      requests: requestPage.items,
      quotes: quotePage.items,
      reviews: reviewPage.items,
      support: supportPage.items,
      users: userPage.items,
      customerNames: userPage.items.map(({ id, name }) => ({ id, name })),
      pagination: {
        providers: providerPage.pagination,
        users: userPage.pagination,
        bookings: bookingPage.pagination,
        requests: requestPage.pagination,
        quotes: quotePage.pagination,
        reviews: reviewPage.pagination,
        support: supportPage.pagination,
      },
    };
  }

  const supportPage = await paginate(
    db
      .select()
      .from(supportRequests)
      .where(eq(supportRequests.userId, user.id))
      .orderBy(desc(supportRequests.createdAt), desc(supportRequests.id)),
    pagination
  );
  const support = supportPage.items;

  if (user.role === 'provider' && provider) {
    const [bookingPage, quotePage, reviewPage] = await Promise.all([
      paginate(
        db.select().from(bookings).where(eq(bookings.providerId, provider.id))
          .orderBy(desc(bookings.createdAt), desc(bookings.id)),
        pagination
      ),
      paginate(
        db.select().from(quotes).where(eq(quotes.providerId, provider.id))
          .orderBy(desc(quotes.createdAt), desc(quotes.id)),
        pagination
      ),
      paginate(
        db.select().from(reviews).where(eq(reviews.providerId, provider.id))
          .orderBy(desc(reviews.createdAt), desc(reviews.id)),
        pagination
      ),
    ]);
    const ownBookings = bookingPage.items;
    const ownQuotes = quotePage.items;
    const ownReviews = reviewPage.items;
    const requestIds = ownQuotes.map((quote) => quote.requestId);
    const openForCategory = and(eq(quoteRequests.category, provider.category), eq(quoteRequests.status, 'Open'));
    const conditions = requestIds.length
      ? or(openForCategory, inArray(quoteRequests.id, requestIds))
      : openForCategory;
    const requestPage = await paginate(
      db
        .select()
        .from(quoteRequests)
        .where(conditions)
        .orderBy(desc(quoteRequests.createdAt), desc(quoteRequests.id)),
      pagination
    );
    const customerIds = [...new Set(ownBookings.map((b) => b.customerId))];
    const customerNames = customerIds.length
      ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, customerIds))
      : [];
    return {
      provider,
      categories,
      providers: providersPage,
      bookings: ownBookings,
      requests: requestPage.items,
      quotes: ownQuotes,
      reviews: ownReviews,
      support,
      users: [],
      customerNames,
      pagination: {
        providers: providerPage.pagination,
        bookings: bookingPage.pagination,
        requests: requestPage.pagination,
        quotes: quotePage.pagination,
        reviews: reviewPage.pagination,
        support: supportPage.pagination,
      },
    };
  }

  if (user.role === 'provider') {
    return {
      provider,
      categories,
      providers: providersPage,
      bookings: [],
      requests: [],
      quotes: [],
      reviews: [],
      support,
      users: [],
      customerNames: [],
      pagination: {
        providers: providerPage.pagination,
        support: supportPage.pagination,
      },
    };
  }

  const [bookingPage, requestPage, reviewPage] = await Promise.all([
    paginate(
      db.select().from(bookings).where(eq(bookings.customerId, user.id))
        .orderBy(desc(bookings.createdAt), desc(bookings.id)),
      pagination
    ),
    paginate(
      db.select().from(quoteRequests).where(eq(quoteRequests.customerId, user.id))
        .orderBy(desc(quoteRequests.createdAt), desc(quoteRequests.id)),
      pagination
    ),
    paginate(
      db.select().from(reviews).where(eq(reviews.customerId, user.id))
        .orderBy(desc(reviews.createdAt), desc(reviews.id)),
      pagination
    ),
  ]);
  const quotePage = await paginate(
    db
      .select()
      .from(quotes)
      .where(inArray(
        quotes.requestId,
        db.select({ id: quoteRequests.id }).from(quoteRequests).where(eq(quoteRequests.customerId, user.id))
      ))
      .orderBy(desc(quotes.createdAt), desc(quotes.id)),
    pagination
  );
  return {
    provider,
    categories,
    providers: providersPage,
    bookings: bookingPage.items,
    requests: requestPage.items,
    quotes: quotePage.items,
    reviews: reviewPage.items,
    support,
    users: [],
    customerNames: [{ id: user.id, name: user.name }],
    pagination: {
      providers: providerPage.pagination,
      bookings: bookingPage.pagination,
      requests: requestPage.pagination,
      quotes: quotePage.pagination,
      reviews: reviewPage.pagination,
      support: supportPage.pagination,
    },
  };
}
