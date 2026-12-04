import sharp from 'sharp';

/** Kept logos fit in this box (the guide shows them in 88×44 and 80×48 tiles, so this covers 3× screens). */
const LOGO_W = 320;
const LOGO_H = 240;

/** sRGB channel (0–255) to linear light. */
const linear = (value: number) => {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
/** Relative luminance of the guide's dark tile (#1C1C21). */
const TILE_LUMINANCE = 0.0117;

/**
 * The logo's visible part (transparent margins cropped, so logos fill their tiles alike), and
 * whether it's dark: the average of its solid pixels has less than 3.2:1 contrast with the tile.
 */
export const logoProcess = async (input: Buffer) => {
  const { data, info } = await sharp(input, { density: 300, limitInputPixels: 50_000_000 })
    .resize({ width: LOGO_W * 2, height: LOGO_H * 2, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  let light = 0;
  let solid = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const alpha = data[i + 3];
      if (alpha <= 24) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
      if (alpha > 128) {
        light += 0.2126 * linear(data[i]) + 0.7152 * linear(data[i + 1]) + 0.0722 * linear(data[i + 2]);
        solid += 1;
      }
    }
  }
  let image = sharp(data, { raw: { width, height, channels: 4 } });
  if (right >= 0) image = image.extract({ left, top, width: right - left + 1, height: bottom - top + 1 });
  const png = await image
    .resize({ width: LOGO_W, height: LOGO_H, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toBuffer();
  const luminance = solid ? light / solid : 1;
  return { png, dark: (luminance + 0.05) / (TILE_LUMINANCE + 0.05) < 3.2 };
};
