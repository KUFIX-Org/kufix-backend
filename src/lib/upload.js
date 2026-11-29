import crypto from 'node:crypto';
import { uploadToCloudinary } from './cloudinary.js';

export const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function extension(mimeType, filename) {
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  const ext = String(filename || '').split('.').pop()?.toLowerCase();
  return ['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? (ext === 'jpeg' ? 'jpg' : ext) : 'bin';
}

function validImage(buffer, mimeType) {
  if (!buffer || buffer.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
      buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
    );
  }
  return mimeType === 'image/webp' &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP';
}

export async function savePublicUpload(file, subfolder) {
  if (!file) return { url: null };
  if (!file.size || !Buffer.isBuffer(file.buffer) || file.size !== file.buffer.length) {
    return { url: null, error: 'The uploaded image is empty or invalid.' };
  }
  if (file.size > MAX_IMAGE_SIZE) return { url: null, error: 'Image must be under 5 MB.' };
  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    return { url: null, error: 'Only JPEG, PNG, or WebP images are permitted.' };
  }

  const buffer = file.buffer;
  if (!validImage(buffer, file.mimetype)) {
    return { url: null, error: 'File contents do not match a valid image format.' };
  }

  if (!/^[a-z0-9_-]+$/i.test(subfolder)) {
    throw new Error('Invalid upload folder');
  }

  const uploaded = await uploadToCloudinary(buffer, {
    public_id: `${subfolder}/${crypto.randomUUID()}`,
    resource_type: 'image',
    type: 'upload',
    overwrite: false,
    format: extension(file.mimetype, file.originalname),
  });
  if (!uploaded.secure_url) throw new Error('Cloudinary did not return a secure URL');
  return { url: uploaded.secure_url };
}
