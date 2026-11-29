import { and, asc, desc, eq, ilike, ne, or } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providers, serviceCategories } from '../db/schema.js';
import { paginate } from './http.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getAllCategories() {
  return db.select().from(serviceCategories).orderBy(asc(serviceCategories.name));
}

export async function getCategories() {
  const all = await getAllCategories();
  return all.filter((c) => c.isActive);
}

export async function findCategoryByName(name) {
  const [category] = await db
    .select()
    .from(serviceCategories)
    .where(eq(serviceCategories.name, name))
    .limit(1);
  return category;
}

export async function categorySlug(name) {
  return (await findCategoryByName(name))?.slug || '';
}

export async function getProviders(filters = {}, pagination) {
  const conditions = [];
  const availability = String(filters.availability || '').toLowerCase();
  if (!availability || availability === 'all') {
    // "all" is intentionally honored; the default catalogue only shows available profiles.
    if (!availability) conditions.push(eq(providers.available, true));
  } else {
    conditions.push(eq(providers.available, ['yes', 'available', 'true', '1'].includes(availability)));
  }
  if (filters.category) {
    conditions.push(
      or(
        eq(providers.category, filters.category),
        ilike(providers.servicesOffered, `%${filters.category}%`)
      )
    );
  }
  if (filters.location) {
    conditions.push(
      or(
        ilike(providers.location, `%${filters.location}%`),
        ilike(providers.area, `%${filters.location}%`)
      )
    );
  }
  if (['yes', 'true', 'checked', '1'].includes(String(filters.verified || '').toLowerCase())) {
    conditions.push(ne(providers.verification, 'Not verified'));
  }

  const query = db
    .select({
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
    })
    .from(providers)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(providers.createdAt), desc(providers.id));

  return paginate(query, pagination);
}

export function offersCategory(provider, category) {
  if (!category) return true;
  if (provider.category === category) return true;
  return String(provider.servicesOffered || '')
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .includes(category);
}

export function servicesOfferedList(provider) {
  const extras = String(provider.servicesOffered || '')
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .filter((c) => c !== provider.category);
  return [provider.category, ...extras];
}

export async function getProvider(id) {
  if (!UUID.test(String(id || ''))) return undefined;
  const [provider] = await db.select().from(providers).where(eq(providers.id, id)).limit(1);
  return provider;
}
