/** Turn dropped / pasted / picked image files into base64 attachments the API accepts. */
export interface ImageAttachment {
  id: string;
  name: string;
  mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  data: string; // base64, no prefix
  preview: string; // data: URL for thumbnails
}

const TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_BYTES = 5 * 1024 * 1024; // per-image API limit
const MAX_SIDE = 2000; // larger images are scaled down; models downsize anyway

const readDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

export function isImageFile(f: File): boolean {
  return f.type.startsWith("image/");
}

export async function toAttachment(file: File): Promise<ImageAttachment> {
  let blob: Blob = file;
  let type = file.type;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error(`${file.name || "That file"} isn't an image Agenters can read.`);
  const tooBig = bitmap.width > MAX_SIDE || bitmap.height > MAX_SIDE || file.size > MAX_BYTES * 0.7;
  // Unsupported formats (HEIC, BMP, TIFF…) and oversized images are re-encoded. GIFs stay as-is to keep animation.
  if (!TYPES.has(type) || (tooBig && type !== "image/gif")) {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    type = type === "image/png" ? "image/png" : "image/jpeg";
    blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("could not encode image"))), type, 0.9));
    if (blob.size > MAX_BYTES && type === "image/png") {
      type = "image/jpeg";
      blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("could not encode image"))), type, 0.85));
    }
  }
  bitmap.close();
  if (blob.size > MAX_BYTES) throw new Error(`${file.name || "Image"} is larger than 5 MB.`);
  const url = await readDataUrl(blob);
  return { id: crypto.randomUUID(), name: file.name || "pasted image", mediaType: type as ImageAttachment["mediaType"], data: url.slice(url.indexOf(",") + 1), preview: url };
}
