import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { providers, verificationDocuments } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
import {
  DOCUMENT_TYPES,
  getDocument,
  loadPendingDocuments,
  loadProviderDocuments,
  readDocumentFile,
  validateDocumentFile,
  storeDocument,
} from '../lib/verification.js';
import { singleDocument } from '../middleware/upload.js';
import { asyncHandler, httpError } from '../middleware/error.js';
import { assert, parsePagination, requireValidId, val } from '../lib/http.js';
import { uploadRateLimiter } from '../middleware/rate-limit.js';

const router = Router();

router.get('/verification/document-types', (req, res) => {
  res.json({ documentTypes: DOCUMENT_TYPES });
});

router.post('/verification/documents', uploadRateLimiter, requireUser('provider'), singleDocument, asyncHandler(async (req, res) => {
  const [provider] = await db
    .select()
    .from(providers)
    .where(eq(providers.userId, req.user.id))
    .limit(1);
  if (!provider) throw httpError(403, 'Complete your provider profile first');

  const documentType = val(req.body?.documentType);
  assert(DOCUMENT_TYPES.some((item) => item.type === documentType), 'Unknown document type');
  assert(req.file, 'Choose a document to upload');

  const error = validateDocumentFile(
    req.file.originalname || '',
    req.file.size,
    req.file.mimetype,
    req.file.buffer
  );
  assert(!error, error || 'Invalid document');

  const document = await storeDocument(
    provider.id,
    documentType,
    req.file.originalname || 'document',
    req.file.buffer,
    req.file.mimetype || 'application/octet-stream'
  );
  res.status(201).json({ ok: true, document });
}));

router.get('/verification/documents', requireUser('provider'), asyncHandler(async (req, res) => {
  const pagination = parsePagination(req.query);
  const [provider] = await db
    .select()
    .from(providers)
    .where(eq(providers.userId, req.user.id))
    .limit(1);
  if (!provider) {
    return res.json({
      documents: [],
      pagination: { page: pagination.page, limit: pagination.limit, hasNextPage: false },
    });
  }
  const result = await loadProviderDocuments(provider.id, pagination);
  res.json({ documents: result.items, pagination: result.pagination });
}));

router.get('/verification/documents/pending', requireUser('admin'), asyncHandler(async (req, res) => {
  const result = await loadPendingDocuments(parsePagination(req.query, { defaultLimit: 50 }));
  res.json({ documents: result.items, pagination: result.pagination });
}));

router.get('/documents/:id', requireUser(), asyncHandler(async (req, res) => {
  const id = requireValidId(req.params.id, 'Document not found');
  const result = await getDocument(id);
  if (!result) throw httpError(404, 'Document not found');

  if (req.user.role !== 'admin') {
    const [provider] = await db
      .select()
      .from(providers)
      .where(eq(providers.userId, req.user.id))
      .limit(1);
    assert(provider && provider.id === result.doc.providerId, 'You cannot access this document', 403);
  }

  const file = await readDocumentFile(result.doc);
  if (!file) throw httpError(404, 'Document not found');

  res.set({
    'Content-Type': result.doc.mimeType || 'application/octet-stream',
    'Content-Length': String(file.length),
    'Content-Disposition': `inline; filename="${result.doc.fileName.replace(/[^a-z0-9._-]/gi, '_')}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(file);
}));

export { and, desc, eq, verificationDocuments };
export default router;
