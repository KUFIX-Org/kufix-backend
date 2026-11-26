import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const UPLOAD_ROOT = process.env.UPLOAD_ROOT || path.join(process.cwd(), 'uploads', 'public');

function extension(mimeType, filename) {
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  const ext = String(filename || '').split('.').pop()?.toLowerCase();
  return ['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? (ext === 'jpeg' ? 'jpg' : ext) : 'bin';
}

function validImage(buffer) {
  if (!buffer || buffer.length < 12) return false;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) return true;
  return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
}

export async function savePublicUpload(file, subfolder) {
  if (!file || !file.size) return { url: null };
  if (file.size > MAX_IMAGE_SIZE) return { url: null, error: 'Image must be under 5 MB.' };
  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    return { url: null, error: 'Only JPEG, PNG, or WebP images are permitted.' };
  }

  const buffer = Buffer.from(file.buffer || []);
  if (!validImage(buffer)) {
    return { url: null, error: 'File contents do not match a valid image format.' };
  }

  const filename = `${crypto.randomUUID()}.${extension(file.mimetype, file.originalname)}`;
  const targetDir = path.join(UPLOAD_ROOT, subfolder);
  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(path.join(targetDir, filename), buffer);
  return { url: `/uploads/${subfolder}/${filename}` };
}
