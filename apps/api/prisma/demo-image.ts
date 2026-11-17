import { deflateSync } from 'node:zlib';

/**
 * A minimal, real PNG encoder — used only by the seed.
 *
 * Why this exists rather than a base64 constant: the seed needs demo imagery at
 * two very different aspect ratios (a 16:6 election banner, a square candidate
 * portrait) and the MediaAsset row must record the TRUE width and height, since
 * the client sizes its layout from those numbers. A PNG can be built at any
 * size in a few lines; a checked-in base64 blob would have to be one fixed size,
 * and a row whose `width` disagrees with its bytes is a layout bug waiting to
 * happen.
 *
 * The bytes are a genuine PNG — correct signature, IHDR, CRC32-framed chunks,
 * zlib-compressed scanlines — so every consumer of the media pipeline (the
 * signed-URL route, `next/image`, a browser `<img>`) treats it exactly like an
 * uploaded file. It is deliberately NOT routed through validateImageUpload();
 * that function guards untrusted client input, and this is built by us.
 */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Standard PNG CRC32 (IEEE 802.3), over the chunk type and its data. */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = -1;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ -1) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

export type Rgb = [number, number, number];

/**
 * A solid-colour RGB PNG. Colour is constant, so every scanline is identical
 * and zlib compresses it to a few hundred bytes whatever the dimensions.
 */
export function solidPng(width: number, height: number, [r, g, b]: Rgb): Buffer {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(`solidPng needs positive integer dimensions, got ${width}x${height}`);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type 2 = truecolour RGB
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  // One filter byte (0 = None) then width RGB triples, repeated per row.
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const at = rowStart + 1 + x * 3;
      raw[at] = r;
      raw[at + 1] = g;
      raw[at + 2] = b;
    }
  }

  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
