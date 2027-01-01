import sharp, { type Sharp } from 'sharp';
import { cleanImage, MAX_IMAGE_PIXELS } from '../../src/common/utils/clean-image.js';

const canvas = (width: number, height: number, background = 'red') =>
  sharp({ create: { width, height, channels: 3, background } });
const GPS = { IFD0: { Copyright: 'secret' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '50/1 5/1 0/1' } };

/** A two-frame animation, 10 × 10 px. */
const animation = async (encode: (s: Sharp) => Sharp) => {
  const frames = await Promise.all(['red', 'blue'].map((c) => canvas(10, 10, c).png().toBuffer()));
  return encode(sharp(frames, { join: { animated: true } })).toBuffer();
};

describe('cleanImage', () => {
  it.each([
    ['image/png', (s: Sharp) => s.png()],
    ['image/jpeg', (s: Sharp) => s.jpeg()],
    ['image/webp', (s: Sharp) => s.webp()],
  ] as const)('%s: removes EXIF with the GPS location, keeps the format', async (mime, encode) => {
    const photo = await encode(canvas(20, 10).withExif(GPS)).toBuffer();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    const meta = await sharp(await cleanImage(photo, mime)).metadata();
    expect(meta.exif).toBeUndefined();
    expect(`image/${meta.format}`).toBe(mime);
  });

  it('turns a rotated photo upright before its orientation tag is lost', async () => {
    const photo = await canvas(20, 10).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const meta = await sharp(await cleanImage(photo, 'image/jpeg')).metadata();
    expect([meta.width, meta.height, meta.orientation]).toEqual([10, 20, undefined]);
  });

  it('PNG stays lossless: more than 256 colours survive', async () => {
    const pixels = Buffer.from(Array.from({ length: 64 * 64 * 3 }, (_, i) => (i * 7919) % 251));
    const raw = { width: 64, height: 64, channels: 3 } as const;
    const png = await sharp(pixels, { raw }).png().toBuffer();
    expect(await sharp(await cleanImage(png, 'image/png')).raw().toBuffer()).toEqual(pixels);
  });

  it.each([
    ['image/gif', (s: Sharp) => s.gif({ delay: [100, 300], loop: 2 })],
    ['image/webp', (s: Sharp) => s.webp({ delay: [100, 300], loop: 2 })],
  ] as const)('%s animation keeps its frames, timing and loop', async (mime, encode) => {
    const meta = await sharp(await cleanImage(await animation(encode), mime), { animated: true }).metadata();
    expect(meta).toMatchObject({ pages: 2, delay: [100, 300], loop: 2 });
  });

  it('removes a GIF comment', async () => {
    const gif = await canvas(4, 4).gif().toBuffer();
    // A comment block (21 FE, length, text, 00) right before the trailer byte.
    const comment = Buffer.concat([Buffer.from([0x21, 0xfe, 6]), Buffer.from('secret'), Buffer.from([0])]);
    const withComment = Buffer.concat([gif.subarray(0, -1), comment, gif.subarray(-1)]);
    expect((await cleanImage(withComment, 'image/gif')).includes('secret')).toBe(false);
  });

  it('415 for a truncated image', async () => {
    const jpeg = await canvas(200, 200).jpeg().toBuffer();
    await expect(cleanImage(jpeg.subarray(0, jpeg.length / 2), 'image/jpeg')).rejects.toMatchObject({ status: 415 });
  });

  it('415 for more pixels than allowed, although the file is small', async () => {
    const png = await canvas(10_000, MAX_IMAGE_PIXELS / 10_000 + 1).png().toBuffer();
    expect(png.length).toBeLessThan(1024 * 1024);
    await expect(cleanImage(png, 'image/png')).rejects.toMatchObject({ status: 415 });
  });
});
