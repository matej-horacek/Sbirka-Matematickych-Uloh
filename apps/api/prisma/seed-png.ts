/**
 * Tiny PNG writer for the library seed: draws a picture from a function, so the repo needs no binary files.
 * Grayscale, 8 bits per pixel, no interlacing.
 */
import { crc32, deflateSync } from 'node:zlib';

/** `ink(x, y)` true = a dark pixel, false = white. */
export function drawPng(width: number, height: number, ink: (x: number, y: number) => boolean): Buffer {
  const rows = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    rows[y * (width + 1)] = 0; // filter type: none
    for (let x = 0; x < width; x++) rows[y * (width + 1) + 1 + x] = ink(x, y) ? 0x22 : 0xff;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // colour type: grayscale
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A right triangle (legs along the left and bottom edge), 3 px lines. */
export function rightTrianglePng(size = 200): Buffer {
  const m = 20; // margin
  const leg = size - 2 * m;
  return drawPng(size, size, (x, y) => {
    const dx = x - m;
    const dy = size - m - y; // up from the bottom leg
    if (dx < 0 || dy < 0 || dx > leg || dy > leg) return false;
    const onLeft = dx < 3;
    const onBottom = dy < 3;
    const onHypotenuse = Math.abs(dx + dy - leg) < 2.5;
    return (onLeft || onBottom || onHypotenuse) && dx + dy <= leg + 2;
  });
}

/** A circle with its radius drawn in, 3 px lines. */
export function circlePng(size = 200): Buffer {
  const c = size / 2;
  const r = size / 2 - 20;
  return drawPng(size, size, (x, y) => {
    const d = Math.hypot(x - c, y - c);
    const onCircle = Math.abs(d - r) < 1.5;
    const onRadius = x >= c && x <= c + r && Math.abs(y - c) < 1.5;
    return onCircle || onRadius;
  });
}
