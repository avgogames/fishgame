import { HttpError } from './middleware/errors.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function cleanText(value, { field, max, fallback }) {
  if (value == null || value === '') {
    if (fallback !== undefined) return fallback;
    throw new HttpError(400, 'invalid_input', `${field} is required`);
  }
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_input', `${field} must be text`);
  // Strip control chars, collapse whitespace.
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (!text) {
    if (fallback !== undefined) return fallback;
    throw new HttpError(400, 'invalid_input', `${field} is required`);
  }
  if (text.length > max) throw new HttpError(400, 'invalid_input', `${field} must be at most ${max} characters`);
  return text;
}

/** Decodes a PNG data URL and checks signature, size and dimensions. */
export function decodePng(dataUrl, maxBytes) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) {
    throw new HttpError(400, 'invalid_image', 'image must be a PNG data URL');
  }
  const buffer = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
  if (buffer.length > maxBytes) throw new HttpError(413, 'image_too_large', 'image is too large');
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new HttpError(400, 'invalid_image', 'image is not a valid PNG');
  }
  // IHDR chunk: width/height at bytes 16..24
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width < 16 || height < 16 || width > 1024 || height > 1024) {
    throw new HttpError(400, 'invalid_image', 'image dimensions out of range');
  }
  return buffer;
}

export function assertId(id) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new HttpError(404, 'not_found', 'fish not found');
  return id;
}

export function clampInt(value, { min, max, fallback }) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
