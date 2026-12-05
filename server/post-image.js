import sharp from 'sharp';
import { photoFormat } from '../src/photo-image.js';

export const imageInputLimit = 3 * 1024 * 1024;
const imageOutputLimit = 1024 * 1024;

export async function sanitizePostImage(bytes) {
  if (!bytes.length || bytes.length > imageInputLimit) throw new Error('Image size is unsupported.');
  const format = photoFormat(bytes);
  if (!format) throw new Error('Unsupported image format.');
  const source = sharp(bytes, { limitInputPixels: 20_000_000, failOn: 'warning' });
  const metadata = await source.metadata();
  if (metadata.format !== format || (metadata.pages ?? 1) > 1) {
    throw new Error('Choose a still JPEG, PNG or WebP image.');
  }
  // Sharp drops EXIF, XMP, IPTC and other source metadata by default.
  const image = source.rotate().flatten({ background: '#ffffff' });
  const encode = (size, quality) => image.clone().resize(size, size, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality }).toBuffer();
  const output = await encode(1600, 83);
  if (output.length <= imageOutputLimit) return output;
  const smaller = await encode(1100, 75);
  if (smaller.length > imageOutputLimit) throw new Error('Choose a smaller image.');
  return smaller;
}
