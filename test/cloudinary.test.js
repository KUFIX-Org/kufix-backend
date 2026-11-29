import 'dotenv/config';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';

process.env.CLOUDINARY_CLOUD_NAME ||= 'test-cloud';
process.env.CLOUDINARY_API_KEY ||= 'test-key';
process.env.CLOUDINARY_API_SECRET ||= 'test-secret';

const [{ v2: cloudinary }, { uploadToCloudinary }] = await Promise.all([
  import('cloudinary'),
  import('../src/lib/cloudinary.js'),
]);

test('Cloudinary stream upload passes options before its callback', async () => {
  const originalUploadStream = cloudinary.uploader.upload_stream;
  const options = { public_id: 'work/test-image', resource_type: 'image' };
  const buffer = Buffer.from('image bytes');

  cloudinary.uploader.upload_stream = (receivedOptions, callback) => {
    assert.deepEqual(receivedOptions, options);
    assert.equal(typeof callback, 'function');
    const stream = new PassThrough();
    stream.on('finish', () => callback(null, { secure_url: 'https://example.test/image' }));
    return stream;
  };

  try {
    const result = await uploadToCloudinary(buffer, options);
    assert.equal(result.secure_url, 'https://example.test/image');
  } finally {
    cloudinary.uploader.upload_stream = originalUploadStream;
  }
});

test('Cloudinary stream upload rejects callback errors and missing results', async () => {
  const originalUploadStream = cloudinary.uploader.upload_stream;
  cloudinary.uploader.upload_stream = (_options, callback) => {
    const stream = new PassThrough();
    stream.on('finish', () => callback(new Error('upload failed')));
    return stream;
  };

  try {
    await assert.rejects(uploadToCloudinary(Buffer.from('image'), {}), /upload failed/);

    cloudinary.uploader.upload_stream = (_options, callback) => {
      const stream = new PassThrough();
      stream.on('finish', () => callback(null, undefined));
      return stream;
    };
    await assert.rejects(
      uploadToCloudinary(Buffer.from('image'), {}),
      /Cloudinary upload returned no result/
    );
  } finally {
    cloudinary.uploader.upload_stream = originalUploadStream;
  }
});
