/**
 * Rules of the RDO photos (spec §5), pure: used by the upload route, the device-side reduction and check:obras.
 */
export const RDO_PHOTOS_MAX = 20;
export const OCCURRENCE_PHOTOS_MAX = 10;
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_QUALITY = 0.7;

export type PhotoMime = "image/jpeg" | "image/png" | "image/webp";
export const PHOTO_EXT: Record<PhotoMime, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** A photo as the screen and the PDF get it (never the `private:` reference). `takenAt` is ISO. */
export type RdoPhoto = { id: string; name: string; takenAt: string | null };

/** The photo type by its first bytes (never only the declared type). Null for anything else. */
export function photoMimeFromBytes(b: Uint8Array): PhotoMime | null {
  const at = (sig: number[], off = 0) => b.length >= off + sig.length && sig.every((x, i) => b[off + i] === x);
  if (at([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (at([0x52, 0x49, 0x46, 0x46]) && at([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/** Width and height with the longer side at most `max`, the proportion kept, never enlarged, at least 1 px. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/**
 * The device's date for a photo: `File.lastModified` in ms, sent apart because the reduction strips the EXIF. Null
 * unless it is a whole number between 2000-01-01 and one day after `now`.
 */
export function takenAtFrom(raw: unknown, now: Date = new Date()): Date | null {
  if (typeof raw !== "string" || !/^\d{1,15}$/.test(raw)) return null;
  const ms = Number(raw);
  if (ms < Date.UTC(2000, 0, 1) || ms > now.getTime() + 86_400_000) return null;
  return new Date(ms);
}
