/**
 * Image validation for the media pipeline.
 *
 * Everything here is decided from the file's own bytes. The client's
 * Content-Type and filename are NEVER consulted — both are trivially forged,
 * and this pipeline stores photographs of minors, so it is the highest-risk
 * surface in the product.
 *
 * The allow-list is deliberately tiny (JPEG / PNG / WebP). Notable rejection:
 * SVG, which is a script-bearing document format, not a picture, and would be
 * stored-XSS if ever served inline.
 *
 * Parsing the real dimensions is not decoration: a file whose header we cannot
 * walk to a width and height is a malformed or polyglot file, and it is
 * rejected here rather than stored and served.
 */

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export type AllowedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface SniffedImage {
  mimeType: AllowedImageMime;
  /** Extension derived from the sniffed type — never from the client name. */
  extension: 'jpg' | 'png' | 'webp';
  width: number | null;
  height: number | null;
}

/** The shape multer hands us. Declared locally so @types/multer is not needed. */
export interface UploadedImage {
  buffer: Buffer;
  size: number;
  mimetype: string;
  originalname: string;
}

export type SniffResult =
  | { ok: true; image: SniffedImage }
  | { ok: false; reason: string };

function startsWith(buffer: Buffer, bytes: number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buffer[offset + i] !== bytes[i]) return false;
  }
  return true;
}

/** A text-ish prefix, used only to produce a clearer rejection message. */
function looksLikeSvg(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 512).toString('latin1').trimStart().toLowerCase();
  return head.startsWith('<?xml') || head.startsWith('<svg') || head.startsWith('<!doctype svg');
}

/* --------------------------------- PNG ---------------------------------- */

function pngSize(buffer: Buffer): { width: number; height: number } | null {
  // 8-byte signature, then the IHDR chunk: length(4) type(4) width(4) height(4)
  if (buffer.length < 24) return null;
  if (buffer.subarray(12, 16).toString('latin1') !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/* --------------------------------- JPEG --------------------------------- */

/** Markers that carry frame dimensions (SOF0..SOF15, excluding DHT/JPG/DAC). */
function isStartOfFrame(marker: number): boolean {
  if (marker < 0xc0 || marker > 0xcf) return false;
  return marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function jpegSize(buffer: Buffer): { width: number; height: number } | null {
  let offset = 2; // skip SOI (FFD8)
  while (offset + 3 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1; // resynchronise past padding
      continue;
    }
    let marker = buffer[offset + 1];
    // Skip runs of 0xFF fill bytes.
    while (marker === 0xff && offset + 2 < buffer.length) {
      offset += 1;
      marker = buffer[offset + 1];
    }
    offset += 2;

    // Standalone markers carry no length payload.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) continue;
    if (marker === 0xda) return null; // start of scan — no frame header found
    if (offset + 1 >= buffer.length) return null;

    const segmentLength = buffer.readUInt16BE(offset);
    if (segmentLength < 2) return null;

    if (isStartOfFrame(marker)) {
      // length(2) precision(1) height(2) width(2)
      if (offset + 7 >= buffer.length) return null;
      return { height: buffer.readUInt16BE(offset + 3), width: buffer.readUInt16BE(offset + 5) };
    }
    offset += segmentLength;
  }
  return null;
}

/* --------------------------------- WebP --------------------------------- */

function webpSize(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 30) return null;
  const fourCC = buffer.subarray(12, 16).toString('latin1');

  if (fourCC === 'VP8X') {
    // flags(4) reserved(3), then canvas width-1 and height-1 as 24-bit LE
    const width = buffer.readUIntLE(24, 3) + 1;
    const height = buffer.readUIntLE(27, 3) + 1;
    return { width, height };
  }

  if (fourCC === 'VP8 ') {
    // chunk size(4) frame tag(3) sync code(3) then 14-bit dimensions
    if (!startsWith(buffer, [0x9d, 0x01, 0x2a], 23)) return null;
    const width = buffer.readUInt16LE(26) & 0x3fff;
    const height = buffer.readUInt16LE(28) & 0x3fff;
    return { width, height };
  }

  if (fourCC === 'VP8L') {
    if (buffer[20] !== 0x2f) return null; // lossless signature byte
    const b = buffer.subarray(21, 25);
    const width = 1 + (((b[1] & 0x3f) << 8) | b[0]);
    const height = 1 + (((b[3] & 0x0f) << 10) | (b[2] << 2) | (b[1] >> 6));
    return { width, height };
  }

  return null;
}

/* -------------------------------- Entry --------------------------------- */

/**
 * Decides whether `buffer` is a real image of an allowed type, and returns its
 * canonical type plus dimensions. Rejections carry a message safe to show a
 * teacher — they explain the rule without leaking anything.
 */
export function sniffImage(buffer: Buffer): SniffResult {
  if (buffer.length === 0) return { ok: false, reason: 'The file is empty.' };

  if (looksLikeSvg(buffer)) {
    return {
      ok: false,
      reason: 'SVG files are not accepted. Upload a JPEG, PNG or WebP image instead.',
    };
  }

  if (startsWith(buffer, [0xff, 0xd8, 0xff])) {
    const size = jpegSize(buffer);
    if (!size) return { ok: false, reason: 'That JPEG appears to be damaged or incomplete.' };
    return {
      ok: true,
      image: { mimeType: 'image/jpeg', extension: 'jpg', width: size.width, height: size.height },
    };
  }

  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    const size = pngSize(buffer);
    if (!size) return { ok: false, reason: 'That PNG appears to be damaged or incomplete.' };
    return {
      ok: true,
      image: { mimeType: 'image/png', extension: 'png', width: size.width, height: size.height },
    };
  }

  // RIFF....WEBP
  if (
    startsWith(buffer, [0x52, 0x49, 0x46, 0x46]) &&
    buffer.length > 12 &&
    buffer.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    const size = webpSize(buffer);
    if (!size) return { ok: false, reason: 'That WebP appears to be damaged or incomplete.' };
    return {
      ok: true,
      image: { mimeType: 'image/webp', extension: 'webp', width: size.width, height: size.height },
    };
  }

  return {
    ok: false,
    reason: 'Only JPEG, PNG and WebP images are accepted.',
  };
}

/**
 * Size + type gate for an uploaded file, in the order that fails fastest:
 * declared size, then real size, then the bytes themselves.
 */
export function validateImageUpload(file: UploadedImage | undefined): SniffResult {
  if (!file) return { ok: false, reason: 'No file was uploaded.' };
  if (file.size > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      reason: `Images must be ${Math.floor(MAX_IMAGE_BYTES / (1024 * 1024))} MB or smaller.`,
    };
  }
  if (file.buffer.length > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      reason: `Images must be ${Math.floor(MAX_IMAGE_BYTES / (1024 * 1024))} MB or smaller.`,
    };
  }
  return sniffImage(file.buffer);
}
