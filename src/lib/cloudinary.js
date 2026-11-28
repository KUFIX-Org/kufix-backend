import { v2 as cloudinary } from 'cloudinary';

const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
const apiKey = process.env.CLOUDINARY_API_KEY;
const apiSecret = process.env.CLOUDINARY_API_SECRET;

cloudinary.config({
  cloud_name: cloudName,
  api_key: apiKey,
  api_secret: apiSecret,
  secure: true,
});

export function assertCloudinaryConfigured() {
  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error('Cloudinary storage is not configured');
  }
}

export function uploadToCloudinary(buffer, options) {
  assertCloudinaryConfigured();
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream((error, result) => {
      if (error) {
        reject(error);
      } else if (!result) {
        reject(new Error('Cloudinary upload returned no result'));
      } else {
        resolve(result);
      }
    }, options);
    stream.end(buffer);
  });
}

export async function downloadAuthenticatedAsset(publicId, resourceType, format) {
  assertCloudinaryConfigured();
  const downloadUrl = cloudinary.utils.private_download_url(publicId, format, {
    resource_type: resourceType,
    type: 'authenticated',
    expires_at: Math.floor(Date.now() / 1000) + 60,
  });
  const response = await fetch(downloadUrl, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    throw new Error(`Cloudinary document download failed (${response.status})`);
  }
  return Buffer.from(await response.arrayBuffer());
}
