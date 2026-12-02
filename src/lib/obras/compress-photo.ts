import { PHOTO_MAX_BYTES, PHOTO_MAX_SIDE, PHOTO_QUALITY, fitWithin } from "@/lib/obras/photo-rules";

/** Why a photo could not be prepared on the device: not decodable (HEIC on some browsers) or too big even reduced. */
export class PhotoError extends Error {
  constructor(readonly code: "decode" | "size") {
    super(code);
  }
}

type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

/** createImageBitmap first (respects the EXIF orientation); an <img> as fallback (Safari decodes HEIC there). */
async function decode(file: File): Promise<Decoded> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }
}

/**
 * The photo reduced on the device (spec §5): longer side PHOTO_MAX_SIDE, JPEG at PHOTO_QUALITY (0.5 if it still
 * passes PHOTO_MAX_BYTES), on white (a transparent PNG would turn black). The original never leaves the device.
 */
export async function compressPhoto(file: File): Promise<Blob> {
  let img: Decoded;
  try {
    img = await decode(file);
  } catch {
    throw new PhotoError("decode");
  }
  try {
    const { width, height } = fitWithin(img.width, img.height, PHOTO_MAX_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d");
    if (!g) throw new PhotoError("decode");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, width, height);
    g.drawImage(img.source, 0, 0, width, height);
    for (const quality of [PHOTO_QUALITY, 0.5]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (!blob) throw new PhotoError("decode");
      if (blob.size <= PHOTO_MAX_BYTES) return blob;
    }
    throw new PhotoError("size");
  } finally {
    img.close();
  }
}
