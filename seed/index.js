import 'dotenv/config';
import { eq, sql } from 'drizzle-orm';
import { db, pool } from '../src/db/index.js';
import { banks, providers, serviceCategories, users } from '../src/db/schema.js';
import { hashPassword } from '../src/lib/auth.js';
import { logError, logInfo } from '../src/lib/logger.js';
import { categoriesSeed } from './data/categories.js';
import { banksSeed } from './data/banks.js';
import { adminSeed } from './data/admin.js';
import { demoSeed } from './data/demo.js';
import { providersSeed } from './data/providers.js';

async function upsertUser(values) {
  const email = String(values.email).trim().toLowerCase();
  const [existing] = await db
    .select()
    .from(users)
    .where(sql`LOWER(${users.email}) = ${email}`)
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(users)
      .set({ ...values, email, isSuspended: false })
      .where(eq(users.id, existing.id))
      .returning();
    return updated;
  }

  const [created] = await db.insert(users).values({ ...values, email }).returning();
  return created;
}

async function ensureProviderForUser(user, values) {
  const [existing] = await db.select().from(providers).where(eq(providers.userId, user.id)).limit(1);
  const payload = {
    userId: user.id,
    name: values.name,
    category: values.category,
    location: values.location,
    area: values.area || values.location,
    bio: values.bio || '',
    experience: values.experience || null,
    verification: values.verification || 'Not verified',
    available: true,
    servicesOffered: '',
    isDemo: false,
  };
  if (existing) {
    await db.update(providers).set(payload).where(eq(providers.id, existing.id));
    return existing;
  }
  const [created] = await db.insert(providers).values(payload).returning();
  return created;
}

async function seed() {
  logInfo('seed_started');

  for (const category of categoriesSeed) {
    await db
      .insert(serviceCategories)
      .values({ ...category, isActive: true })
      .onConflictDoUpdate({
        target: serviceCategories.slug,
        set: {
          name: category.name,
          description: category.description,
          icon: category.icon,
          tone: category.tone,
          isActive: true,
        },
      });
  }
  logInfo('seed_categories_completed', { count: categoriesSeed.length });

  for (const bank of banksSeed) {
    await db
      .insert(banks)
      .values({ ...bank, country: 'nigeria', isActive: true })
      .onConflictDoUpdate({
        target: banks.code,
        set: { name: bank.name, country: 'nigeria', isActive: true },
      });
  }
  logInfo('seed_banks_completed', { count: banksSeed.length });

  await upsertUser({
    ...adminSeed,
    email: adminSeed.email.toLowerCase(),
    passwordHash: await hashPassword(adminSeed.password),
  });
  logInfo('seed_admin_completed');

  const demoHash = await hashPassword(demoSeed.password);
  for (const demo of demoSeed.users) {
    const user = await upsertUser({
      name: demo.name,
      email: demo.email.toLowerCase(),
      phone: demo.phone,
      location: demo.location,
      role: demo.role,
      passwordHash: demoHash,
    });
    if (demo.role === 'provider') {
      await ensureProviderForUser(user, demo);
    }
  }
  logInfo('seed_demo_accounts_completed', { count: demoSeed.users.length });

  const providerHash = await hashPassword('KufixPro2026!');
  for (const item of providersSeed) {
    const user = await upsertUser({
      name: item.name,
      email: item.userEmail.toLowerCase(),
      phone: item.phone,
      location: item.location,
      role: 'provider',
      passwordHash: providerHash,
    });

    const payload = {
      id: item.id,
      userId: user.id,
      name: item.name,
      category: item.category,
      location: item.location,
      area: item.area,
      bio: item.bio,
      experience: item.experience,
      avatar: item.avatar,
      verification: item.verification,
      available: item.available,
      servicesOffered: '',
      isDemo: false,
    };
    const [existing] = await db.select().from(providers).where(eq(providers.id, item.id)).limit(1);
    if (existing) {
      await db.update(providers).set(payload).where(eq(providers.id, item.id));
    } else {
      await db.insert(providers).values(payload);
    }
  }
  logInfo('seed_provider_profiles_completed', { count: providersSeed.length });

  logInfo('seed_completed');
}

seed()
  .catch((error) => {
    logError('seed_failed', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
