import { ApiError } from "./api";

const MAX_EDGE = 2000; // a letter page stays readable at this size
const MAX_BYTES = 15 * 1024 * 1024; // the API's own limit

/**
 * A phone photo made small enough to send over a weak signal. PDFs, and any
 * image this browser cannot decode (HEIC outside Safari), go as they are.
 */
export async function preparePhoto(file: File): Promise<File> {
  const small = file.type.startsWith("image/") ? await shrink(file).catch(() => null) : null;
  const out = small && small.size > 0 && small.size < file.size ? small : file;
  if (out.size > MAX_BYTES) throw new ApiError(413, "This file is too large. The limit is 15 MB.", null);
  return out;
}

async function shrink(file: File): Promise<File | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff"; // transparent PNGs would turn black in a JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
    return blob && new File([blob], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
