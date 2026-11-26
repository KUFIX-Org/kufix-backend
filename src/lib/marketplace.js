import { asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providers, serviceCategories } from '../db/schema.js';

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

export async function getProviders(filters = {}) {
  const rows = await db
    .select()
    .from(providers)
    .where(eq(providers.available, true))
    .orderBy(desc(providers.createdAt));

  return rows.filter((p) => {
    if (filters.category && !offersCategory(p, filters.category)) return false;
    if (filters.location) {
      const haystack = `${p.location} ${p.area}`.toLowerCase();
      if (!haystack.includes(String(filters.location).toLowerCase())) return false;
    }
    if (filters.availability && filters.availability !== 'all') {
      const flag = String(filters.availability).toLowerCase();
      const wantsAvailable = ['yes', 'available', 'true', '1'].includes(flag);
      if (p.available !== wantsAvailable) return false;
    }
    if (filters.verified && ['yes', 'true', 'checked', '1'].includes(String(filters.verified).toLowerCase())) {
      if (p.verification === 'Not verified') return false;
    }
    return true;
  });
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
