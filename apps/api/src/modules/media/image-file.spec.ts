import { MAX_IMAGE_BYTES, sniffImage, validateImageUpload } from './image-file';

/**
 * These tests exist because image validation is the highest-risk surface in the
 * product: it stores photographs of minors, and every input is attacker-supplied.
 * Each case is written as raw bytes rather than importing a fixture file, so the
 * test states exactly what the parser is being asked to accept.
 */

/** 8-byte PNG signature, then a well-formed IHDR carrying width/height. */
function png(width: number, height: number): Buffer {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8); // IHDR chunk length
  head.write('IHDR', 12, 'latin1');
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return head;
}

/** SOI, a JFIF APP0 segment, then an SOF0 frame header carrying the dimensions. */
function jpeg(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(30);
  let o = 0;
  const push = (...bytes: number[]) => {
    for (const b of bytes) buffer[o++] = b;
  };
  push(0xff, 0xd8); // SOI
  push(0xff, 0xe0, 0x00, 0x10); // APP0, length 16
  push(...Buffer.from('JFIF\0', 'latin1'), 1, 1, 0, 0, 1, 0, 1, 0, 0);
  push(0xff, 0xc0, 0x00, 0x11, 0x08); // SOF0, length 17, 8-bit precision
  buffer.writeUInt16BE(height, o);
  o += 2;
  buffer.writeUInt16BE(width, o);
  o += 2;
  push(0x03); // component count
  return buffer;
}

/** RIFF/WEBP container with a VP8X extended-format header. */
function webpVp8x(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(30);
  Buffer.from('RIFF', 'latin1').copy(buffer, 0);
  Buffer.from('WEBP', 'latin1').copy(buffer, 8);
  Buffer.from('VP8X', 'latin1').copy(buffer, 12);
  buffer.writeUIntLE(width - 1, 24, 3);
  buffer.writeUIntLE(height - 1, 27, 3);
  return buffer;
}

/** Lossless WebP, whose dimensions are bit-packed across a 4-byte window. */
function webpVp8l(bytes: [number, number, number, number]): Buffer {
  const buffer = Buffer.alloc(30);
  Buffer.from('RIFF', 'latin1').copy(buffer, 0);
  Buffer.from('WEBP', 'latin1').copy(buffer, 8);
  Buffer.from('VP8L', 'latin1').copy(buffer, 12);
  buffer[20] = 0x2f; // lossless signature byte
  bytes.forEach((b, i) => (buffer[21 + i] = b));
  return buffer;
}

describe('sniffImage', () => {
  it('accepts a PNG and reads its declared dimensions', () => {
    const result = sniffImage(png(320, 240));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.image.mimeType).toBe('image/png');
    expect(result.image.extension).toBe('png');
    expect(result.image.width).toBe(320);
    expect(result.image.height).toBe(240);
  });

  it('accepts a JPEG and walks to the SOF0 frame header', () => {
    const result = sniffImage(jpeg(1024, 768));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.image.mimeType).toBe('image/jpeg');
    expect(result.image.extension).toBe('jpg');
    expect(result.image.width).toBe(1024);
    expect(result.image.height).toBe(768);
  });

  it('accepts a VP8X WebP', () => {
    const result = sniffImage(webpVp8x(800, 600));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.image.mimeType).toBe('image/webp');
    expect(result.image.width).toBe(800);
    expect(result.image.height).toBe(600);
  });

  it('reads the bit-packed dimensions of a lossless (VP8L) WebP', () => {
    const result = sniffImage(webpVp8l([0x8f, 0x41, 0x4b, 0x00]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.image.width).toBe(400);
    expect(result.image.height).toBe(302);
  });

  it('rejects SVG even when it is named .jpg — the classic stored-XSS upload', () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>fetch("/steal")</script></svg>',
      'utf8',
    );
    const result = sniffImage(svg);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toMatch(/SVG/i);

    // The same bytes through the full upload gate, declaring an image type.
    const gated = validateImageUpload({
      buffer: svg,
      size: svg.length,
      mimetype: 'image/jpeg',
      originalname: 'photo.jpg',
    });
    expect(gated.ok).toBe(false);
  });

  it('rejects SVG sent as an XML declaration, whatever the client claimed', () => {
    const svg = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(sniffImage(svg).ok).toBe(false);
  });

  it('accepts a JPEG magic prefix followed by newlines before the SVG body', () => {
    // A polyglot: JPEG magic bytes with an SVG payload. The JPEG walker finds no
    // frame header, so it must be refused rather than stored.
    const polyglot = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.from('\n\n<svg xmlns="http://www.w3.org/2000/svg"/>'),
    ]);
    expect(sniffImage(polyglot).ok).toBe(false);
  });

  it('rejects a PNG whose header is truncated before the IHDR dimensions', () => {
    expect(sniffImage(png(10, 10).subarray(0, 20)).ok).toBe(false);
  });

  it('rejects a PNG whose IHDR chunk is not where it claims to be', () => {
    const mangled = png(10, 10);
    mangled.write('XXXX', 12, 'latin1');
    expect(sniffImage(mangled).ok).toBe(false);
  });

  it('rejects a JPEG with no frame header (scan data only)', () => {
    const scanOnly = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0x00, 0x00]);
    expect(sniffImage(scanOnly).ok).toBe(false);
  });

  it('rejects a WebP whose RIFF header lies about the format', () => {
    const notWebp = Buffer.alloc(30);
    Buffer.from('RIFF', 'latin1').copy(notWebp, 0);
    Buffer.from('AVI ', 'latin1').copy(notWebp, 8);
    expect(sniffImage(notWebp).ok).toBe(false);
  });

  it('rejects non-image content, empty files, and unknown formats', () => {
    expect(sniffImage(Buffer.from('<?php system($_GET[0]); ?>')).ok).toBe(false);
    expect(sniffImage(Buffer.alloc(0)).ok).toBe(false);
    expect(sniffImage(Buffer.from('%PDF-1.7')).ok).toBe(false);
    expect(sniffImage(Buffer.from([0x1f, 0x8b, 0x08, 0x00])).ok).toBe(false); // gzip
  });

  it('never trusts the declared MIME type or filename', () => {
    // A valid PNG declared as text/plain with a .txt name is still a PNG: the
    // bytes decide, and the stored type comes from the sniff, not the client.
    const result = validateImageUpload({
      buffer: png(64, 64),
      size: 24,
      mimetype: 'text/plain',
      originalname: 'notes.txt',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.image.mimeType).toBe('image/png');
    expect(result.image.extension).toBe('png');
  });
});

describe('validateImageUpload', () => {
  const uploaded = (buffer: Buffer, size?: number) => ({
    buffer,
    size: size ?? buffer.length,
    mimetype: 'image/png',
    originalname: 'x.png',
  });

  it('rejects a missing file', () => {
    const result = validateImageUpload(undefined);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toMatch(/No file/i);
  });

  it('rejects a file over the 5 MB cap before inspecting its bytes', () => {
    const result = validateImageUpload(uploaded(png(8, 8), MAX_IMAGE_BYTES + 1));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toMatch(/5 MB/);
  });

  it('rejects an over-cap buffer even when the declared size lies', () => {
    // Declared size is inside the cap; the real buffer is not. Both are checked.
    const result = validateImageUpload(uploaded(Buffer.alloc(MAX_IMAGE_BYTES + 1), 10));
    expect(result.ok).toBe(false);
  });

  it('accepts a file exactly at the cap', () => {
    const buffer = png(8, 8);
    const padded = Buffer.concat([buffer, Buffer.alloc(MAX_IMAGE_BYTES - buffer.length)]);
    expect(padded.length).toBe(MAX_IMAGE_BYTES);
    expect(validateImageUpload(uploaded(padded)).ok).toBe(true);
  });
});
