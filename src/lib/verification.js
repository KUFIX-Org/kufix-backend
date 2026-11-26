import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providers, verificationDocuments } from '../db/schema.js';
import { DOCUMENT_TYPES } from '../config/lookups.js';

const PRIVATE_ROOT = process.env.PRIVATE_UPLOAD_ROOT || path.join(process.cwd(), 'uploads', 'private', 'verification');
const MAX_DOCUMENT_SIZE = 5 * 1024 * 1024;

const ALLOWED = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/heic': ['heic'],
  'application/pdf': ['pdf'],
};

export { DOCUMENT_TYPES };

export function levelForDocument(type) {
  return DOCUMENT_TYPES.find((d) => d.type === type)?.level || 'Identity checked';
}

export function validateDocumentFile(name, size, mimeType, buffer) {
  if (size > MAX_DOCUMENT_SIZE) return 'File is too large (max 5 MB)';
  const ext = String(name || '').split('.').pop()?.toLowerCase() || '';
  const extOk = Object.values(ALLOWED).some((extensions) => extensions.includes(ext));
  const mimeOk = Object.keys(ALLOWED).includes(mimeType) || mimeType === '';
  if (!extOk && !mimeOk) return 'Only JPEG, PNG, WebP, HEIC or PDF documents are accepted';

  if (buffer && buffer.length >= 4) {
    const isPdf = buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46;
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    const isRiff = buffer.toString('ascii', 0, 4) === 'RIFF';
    const isHeic = buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp';
    if (!isPdf && !isJpeg && !isPng && !isRiff && !isHeic) {
      return 'File contents do not match an approved image or PDF document format';
    }
  }
  return null;
}

export async function storeDocument(providerId, documentType, originalName, buffer, mimeType) {
  if (!DOCUMENT_TYPES.some((d) => d.type === documentType)) throw new Error('Unknown document type');
  const extension = String(originalName || '').includes('.')
    ? String(originalName).split('.').pop().toLowerCase().slice(0, 10)
    : 'bin';
  const stored = `${crypto.randomUUID()}.${extension}`;
  await fs.mkdir(PRIVATE_ROOT, { recursive: true });
  await fs.writeFile(path.join(PRIVATE_ROOT, stored), buffer);
  const [row] = await db
    .insert(verificationDocuments)
    .values({
      providerId,
      documentType,
      fileName: String(originalName || 'document').slice(0, 255),
      filePath: stored,
      mimeType: mimeType || 'application/octet-stream',
      fileSize: buffer.length,
    })
    .returning();
  return row;
}

export async function getDocumentFile(id) {
  const [doc] = await db.select().from(verificationDocuments).where(eq(verificationDocuments.id, id)).limit(1);
  if (!doc) return null;
  const [provider] = await db.select().from(providers).where(eq(providers.id, doc.providerId)).limit(1);
  const file = await fs.readFile(path.join(PRIVATE_ROOT, doc.filePath)).catch(() => null);
  return { doc, provider, file };
}

export async function latestLevelFor(providerId) {
  const approved = await db
    .select()
    .from(verificationDocuments)
    .where(and(eq(verificationDocuments.providerId, providerId), eq(verificationDocuments.status, 'approved')))
    .orderBy(desc(verificationDocuments.createdAt))
    .limit(10);
  if (!approved.length) return null;
  const levels = approved.map((d) => levelForDocument(d.documentType));
  const order = ['Phone verified', 'Identity checked', 'Business/profile reviewed', 'Professional credentials checked'];
  return levels.sort((a, b) => order.indexOf(b) - order.indexOf(a))[0];
}

export async function loadProviderDocuments(providerId) {
  return db
    .select()
    .from(verificationDocuments)
    .where(eq(verificationDocuments.providerId, providerId))
    .orderBy(desc(verificationDocuments.createdAt));
}

export async function loadPendingDocuments() {
  const rows = await db
    .select()
    .from(verificationDocuments)
    .where(eq(verificationDocuments.status, 'pending'))
    .orderBy(desc(verificationDocuments.createdAt))
    .limit(50);
  const providerRows = await db.select().from(providers);
  return rows.map((doc) => ({ ...doc, provider: providerRows.find((p) => p.id === doc.providerId) }));
}
