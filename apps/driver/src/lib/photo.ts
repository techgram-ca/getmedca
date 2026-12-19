/**
 * Camera photos, made small enough to send from one bar of signal.
 *
 * A 12 MP phone photo is 3–5 MB, and on a weak uplink that is minutes, not
 * seconds — which is what a driver standing in a stairwell was waiting out.
 * Re-encoded to a long edge of 1600px at quality 0.75 the same photo is
 * usually 200–400 KB: the same picture of the same door, an order of
 * magnitude less to push.
 *
 * It also takes two sharp edges off the old path. A serverless request body
 * is capped near 4.5 MB, so a large enough photo used to fail outright
 * rather than slowly; and an iPhone that hands over HEIC was rejected by the
 * bucket's allowed types, because `assertDocType` takes JPEG, PNG and WebP.
 * Both land here as a JPEG of a few hundred KB.
 *
 * Every failure path returns the original file untouched. A browser quirk
 * should cost a driver a slow upload, never a lost proof of delivery.
 */

/** The long edge and quality an ordinary doorstep photo is worth. */
const LONG_EDGE = 1600;
const QUALITY = 0.75;

/**
 * An ID photo is read by a person afterwards, so it keeps more of itself.
 * Still about a quarter of the original.
 */
const LONG_EDGE_DETAILED = 2200;
const QUALITY_DETAILED = 0.85;

/** What the private bucket will take as-is (see `assertDocType`). */
const BUCKET_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export type PreparedPhoto = {
  /** What to send. The original when nothing could be gained, or decoding failed. */
  file: File;
  /** What came off the camera, for the line under the preview. */
  originalBytes: number;
};

type Decoded = {
  width: number;
  height: number;
  source: CanvasImageSource;
  release: () => void;
};

/**
 * Decode to something `drawImage` takes, with the EXIF rotation applied.
 *
 * `createImageBitmap` is the fast path and does the decode off the main
 * thread; `imageOrientation: "from-image"` is what stops a portrait photo
 * being stored on its side. Where it is missing or refuses the file, an
 * `<img>` does the same job — browsers have defaulted to `image-orientation:
 * from-image` for years, and `naturalWidth` is the rotated width.
 */
async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { width: bitmap.width, height: bitmap.height, source: bitmap, release: () => bitmap.close() };
    } catch {
      // A format this browser will not decode off-thread. The <img> below
      // may still manage it.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("The photo could not be decoded"));
      img.src = url;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      source: img,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/** Shrink a camera photo. `detailed` is for the ID photo a controlled substance needs. */
export async function preparePhoto(file: File, { detailed = false } = {}): Promise<PreparedPhoto> {
  const original = { file, originalBytes: file.size };
  const longEdge = detailed ? LONG_EDGE_DETAILED : LONG_EDGE;
  const quality = detailed ? QUALITY_DETAILED : QUALITY;

  let decoded: Decoded | null = null;
  try {
    decoded = await decode(file);
    if (!decoded.width || !decoded.height) return original;

    const scale = Math.min(1, longEdge / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return original;
    ctx.drawImage(decoded.source, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob || blob.size === 0) return original;

    // An already-small photo can come back bigger than it went in. Keep
    // whichever is smaller — unless the original is a type the bucket would
    // refuse, in which case the JPEG is the only one that can be stored.
    if (blob.size >= file.size && BUCKET_TYPES.has(file.type)) return original;

    return { file: new File([blob], "delivery.jpg", { type: "image/jpeg" }), originalBytes: file.size };
  } catch {
    return original;
  } finally {
    decoded?.release();
  }
}

/** Sizes as a driver would say them: "2.8 MB", "240 KB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
