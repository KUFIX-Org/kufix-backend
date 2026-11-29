import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providers, verificationDocuments } from '../db/schema.js';
import { DOCUMENT_TYPES } from '../config/lookups.js';
import { downloadAuthenticatedAsset, uploadToCloudinary } from './cloudinary.js';
import { paginate } from './http.js';

const CLOUDINARY_FILE_PREFIX = 'cloudinary:';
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
  if (
    size <= 0 || size > MAX_DOCUMENT_SIZE || !buffer ||
    buffer.length === 0 || buffer.length !== size
  ) {
    return 'File must be between 1 byte and 5 MB';
  }
  const ext = String(name || '').split('.').pop()?.toLowerCase() || '';
  const allowedExtensions = ALLOWED[mimeType];
  const extOk = Object.values(ALLOWED).some((extensions) => extensions.includes(ext));
  if (
    !extOk ||
    (mimeType && (!allowedExtensions || !allowedExtensions.includes(ext)))
  ) {
    return 'Only matching JPEG, PNG, WebP, HEIC or PDF documents are accepted';
  }

  const isPdf = buffer.length >= 4 && buffer.toString('ascii', 0, 4) === '%PDF';
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng = buffer.length >= 8 &&
    buffer.toString('hex', 0, 8) === '89504e470d0a1a0a';
  const isWebp = buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP';
  const heicBrand = buffer.length >= 12 ? buffer.toString('ascii', 8, 12) : '';
  const isHeic = buffer.toString('ascii', 4, 8) === 'ftyp' &&
    ['heic', 'heix', 'hevc', 'hevx'].includes(heicBrand);

  const contentMatchesExtension =
    (isPdf && ext === 'pdf') ||
    (isJpeg && ['jpg', 'jpeg'].includes(ext)) ||
    (isPng && ext === 'png') ||
    (isWebp && ext === 'webp') ||
    (isHeic && ext === 'heic');
  if (!contentMatchesExtension) {
    return 'File contents do not match the approved file extension';
  }
  return null;
}

export async function storeDocument(providerId, documentType, originalName, buffer, mimeType) {
  if (!DOCUMENT_TYPES.some((d) => d.type === documentType)) throw new Error('Unknown document type');
  const extension = String(originalName || '').includes('.')
    ? String(originalName).split('.').pop().toLowerCase().slice(0, 10)
    : 'bin';
  const resourceType = mimeType?.startsWith('image/') || ALLOWED['image/jpeg'].includes(extension) ||
    ALLOWED['image/png'].includes(extension) || ALLOWED['image/webp'].includes(extension) ||
    ALLOWED['image/heic'].includes(extension)
    ? 'image'
    : 'raw';
  const publicId = `verification/${crypto.randomUUID()}${resourceType === 'raw' ? `.${extension}` : ''}`;
  await uploadToCloudinary(buffer, {
    public_id: publicId,
    resource_type: resourceType,
    type: 'authenticated',
    overwrite: false,
    headers: 'X-Robots-Tag: noindex',
  });
  const [row] = await db
    .insert(verificationDocuments)
    .values({
      providerId,
      documentType,
      fileName: String(originalName || 'document').slice(0, 255),
      filePath: `${CLOUDINARY_FILE_PREFIX}${publicId}`,
      mimeType: mimeType || 'application/octet-stream',
      fileSize: buffer.length,
    })
    .returning();
  return row;
}

export async function getDocument(id) {
  const [doc] = await db.select().from(verificationDocuments).where(eq(verificationDocuments.id, id)).limit(1);
  return doc ? { doc } : null;
}

export async function readDocumentFile(doc) {
  if (doc.filePath.startsWith(CLOUDINARY_FILE_PREFIX)) {
    const publicId = doc.filePath.slice(CLOUDINARY_FILE_PREFIX.length);
    const resourceType = doc.mimeType === 'application/pdf' || publicId.endsWith('.pdf') ? 'raw' : 'image';
    const format = resourceType === 'raw'
      ? String(doc.fileName || '').split('.').pop()?.toLowerCase()
      : undefined;
    const file = await downloadAuthenticatedAsset(publicId, resourceType, format);
    if (file.length > MAX_DOCUMENT_SIZE) throw new Error('Stored verification document exceeds the allowed size');
    return file;
  }

  try {
    return await fs.readFile(path.join(PRIVATE_ROOT, doc.filePath));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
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

export async function loadProviderDocuments(providerId, pagination) {
  return paginate(
    db
      .select({
        id: verificationDocuments.id,
        providerId: verificationDocuments.providerId,
        documentType: verificationDocuments.documentType,
        fileName: verificationDocuments.fileName,
        mimeType: verificationDocuments.mimeType,
        fileSize: verificationDocuments.fileSize,
        status: verificationDocuments.status,
        adminNote: verificationDocuments.adminNote,
        reviewedAt: verificationDocuments.reviewedAt,
        createdAt: verificationDocuments.createdAt,
      })
      .from(verificationDocuments)
      .where(eq(verificationDocuments.providerId, providerId))
      .orderBy(desc(verificationDocuments.createdAt), desc(verificationDocuments.id)),
    pagination
  );
}

export async function loadPendingDocuments(pagination) {
  const result = await paginate(
    db
      .select({
        document: verificationDocuments,
        provider: {
          id: providers.id,
          name: providers.name,
          category: providers.category,
          location: providers.location,
        },
      })
      .from(verificationDocuments)
      .innerJoin(providers, eq(providers.id, verificationDocuments.providerId))
      .where(eq(verificationDocuments.status, 'pending'))
      .orderBy(desc(verificationDocuments.createdAt), desc(verificationDocuments.id)),
    pagination
  );
  return {
    ...result,
    items: result.items.map(({ document, provider }) => ({ ...document, provider })),
  };
}
