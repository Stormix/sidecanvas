import { assetPath } from "@sidecanvas/shared/api";
import {
  type AllowedImageMimeType,
  IMAGE_EXTENSIONS,
  MAX_ASSET_BYTES,
} from "@sidecanvas/shared/constants";
import { HttpError, imageTooLarge } from "./errors";

/** 128 bits of SHA-256: unique per content, short enough for tidy URLs. */
const HASH_HEX_LENGTH = 32;

export type ImageInfo = {
  mimeType: AllowedImageMimeType;
  /** Display size, after EXIF orientation for JPEGs, as browsers render it. */
  width: number;
  height: number;
  isAnimated: boolean;
};

export type StoredAsset = ImageInfo & {
  /** File name under the assets directory. */
  file: string;
  /** Server-relative URL, `/assets/<file>`. */
  src: string;
  size: number;
  /** The content hash, also used for a stable asset record id. */
  hash: string;
};

/** Checks the bytes are an allowed image and names the file after their content hash. */
export async function prepareAsset(
  bytes: Buffer<ArrayBuffer>,
): Promise<StoredAsset> {
  if (bytes.length === 0)
    throw new HttpError("bad_request", "the image is empty");
  if (bytes.length > MAX_ASSET_BYTES) throw imageTooLarge();
  const info = sniffImage(bytes);
  if (!info) {
    throw new HttpError(
      "unsupported_media_type",
      "not a PNG, JPEG, GIF or WebP image (checked by content; SVG is not accepted)",
    );
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hash = Array.from(digest.subarray(0, HASH_HEX_LENGTH / 2), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const file = `${hash}.${IMAGE_EXTENSIONS[info.mimeType]}`;
  return { ...info, file, src: assetPath(file), size: bytes.length, hash };
}

/**
 * Identifies PNG, JPEG, GIF and WebP by their magic bytes and reads their pixel size. Anything
 * else, including SVG (which can carry script), returns null.
 */
export function sniffImage(bytes: Buffer): ImageInfo | null {
  const info =
    readPng(bytes) ?? readJpeg(bytes) ?? readGif(bytes) ?? readWebp(bytes);
  return info && info.width > 0 && info.height > 0 ? info : null;
}

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

function readPng(b: Buffer): ImageInfo | null {
  if (b.length < 24 || !b.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (b.toString("latin1", 12, 16) !== "IHDR") return null;
  let isAnimated = false;
  let offset = 8;
  while (offset + 8 <= b.length) {
    const length = b.readUInt32BE(offset);
    const type = b.toString("latin1", offset + 4, offset + 8);
    if (type === "acTL") isAnimated = true;
    if (type === "IDAT" || type === "IEND") break;
    offset += 12 + length;
  }
  return {
    mimeType: "image/png",
    width: b.readUInt32BE(16),
    height: b.readUInt32BE(20),
    isAnimated,
  };
}

/** SOFn markers carry the frame size; C4 (DHT), C8 (JPG) and CC (DAC) share the range but do not. */
function isStartOfFrame(marker: number): boolean {
  return (
    marker >= 0xc0 &&
    marker <= 0xcf &&
    marker !== 0xc4 &&
    marker !== 0xc8 &&
    marker !== 0xcc
  );
}

function readJpeg(b: Buffer): ImageInfo | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff)
    return null;
  let orientation = 1;
  let offset = 2;
  while (offset + 4 <= b.length) {
    if (b[offset] !== 0xff) return null;
    const marker = b[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (
      marker === 0xd8 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = b.readUInt16BE(offset + 2);
    if (length < 2) return null;
    if (marker === 0xe1)
      orientation =
        exifOrientation(b, offset + 4, offset + 2 + length) ?? orientation;
    if (isStartOfFrame(marker)) {
      if (offset + 9 > b.length) return null;
      const height = b.readUInt16BE(offset + 5);
      const width = b.readUInt16BE(offset + 7);
      const swapped = orientation >= 5 && orientation <= 8;
      return {
        mimeType: "image/jpeg",
        width: swapped ? height : width,
        height: swapped ? width : height,
        isAnimated: false,
      };
    }
    offset += 2 + length;
  }
  return null;
}

/** Reads tag 0x0112 from the TIFF IFD0 inside an APP1 "Exif" segment spanning [start, end). */
function exifOrientation(b: Buffer, start: number, end: number): number | null {
  if (
    end > b.length ||
    end - start < 14 ||
    b.toString("latin1", start, start + 6) !== "Exif\0\0"
  ) {
    return null;
  }
  const tiff = start + 6;
  const order = b.toString("latin1", tiff, tiff + 2);
  if (order !== "II" && order !== "MM") return null;
  const little = order === "II";
  const u16 = (at: number) =>
    little ? b.readUInt16LE(at) : b.readUInt16BE(at);
  const u32 = (at: number) =>
    little ? b.readUInt32LE(at) : b.readUInt32BE(at);
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) return null;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > end) return null;
    if (u16(entry) === 0x0112) return u16(entry + 8);
  }
  return null;
}

function readGif(b: Buffer): ImageInfo | null {
  const signature = b.toString("latin1", 0, 6);
  if (b.length < 13 || (signature !== "GIF87a" && signature !== "GIF89a"))
    return null;
  return {
    mimeType: "image/gif",
    width: b.readUInt16LE(6),
    height: b.readUInt16LE(8),
    isAnimated: countGifFrames(b, 2) > 1,
  };
}

const colorTableSize = (flags: number) =>
  flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0;

/** Walks the GIF block stream, counting image descriptors up to `limit`. */
function countGifFrames(b: Buffer, limit: number): number {
  const skipSubBlocks = (from: number) => {
    let at = from;
    while (at < b.length) {
      const size = b[at] ?? 0;
      at += 1;
      if (size === 0) return at;
      at += size;
    }
    return at;
  };
  let offset = 13 + colorTableSize(b[10] ?? 0);
  let frames = 0;
  while (offset < b.length && frames < limit) {
    const introducer = b[offset];
    if (introducer === 0x2c) {
      frames++;
      if (offset + 10 > b.length) break;
      offset += 10 + colorTableSize(b[offset + 9] ?? 0);
      offset = skipSubBlocks(offset + 1);
    } else if (introducer === 0x21) {
      offset = skipSubBlocks(offset + 2);
    } else {
      break;
    }
  }
  return frames;
}

function readWebp(b: Buffer): ImageInfo | null {
  if (
    b.length < 30 ||
    b.toString("latin1", 0, 4) !== "RIFF" ||
    b.toString("latin1", 8, 12) !== "WEBP"
  ) {
    return null;
  }
  const chunk = b.toString("latin1", 12, 16);
  if (chunk === "VP8 ") {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return {
      mimeType: "image/webp",
      width: b.readUInt16LE(26) & 0x3fff,
      height: b.readUInt16LE(28) & 0x3fff,
      isAnimated: false,
    };
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null;
    const bits = b.readUInt32LE(21);
    return {
      mimeType: "image/webp",
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
      isAnimated: false,
    };
  }
  if (chunk === "VP8X") {
    return {
      mimeType: "image/webp",
      width: b.readUIntLE(24, 3) + 1,
      height: b.readUIntLE(27, 3) + 1,
      isAnimated: ((b[20] ?? 0) & 0x02) !== 0,
    };
  }
  return null;
}
