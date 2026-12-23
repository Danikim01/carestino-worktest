import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { addCustomerMessage, saveFacts } from "./db.ts";
import type { Order } from "./domain.ts";

const UPLOADS_DIR = "data/uploads";
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

type Photo = { bytes: Uint8Array; mediaType: "image/jpeg" | "image/png" | "image/webp" };

async function storePhoto({ bytes, mediaType }: Photo): Promise<string> {
  if (!Object.hasOwn(EXTENSIONS, mediaType)) throw new Error("La foto tiene que ser JPG, PNG o WebP.");
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new Error("La foto no puede pesar más de 5 MB.");
  const name = `${randomUUID()}.${EXTENSIONS[mediaType]}`;
  await mkdir(UPLOADS_DIR, { recursive: true });
  await writeFile(join(UPLOADS_DIR, name), bytes);
  return name;
}

export async function submitMessage(input: {
  caseId?: string;
  customer: string;
  text: string;
  order: Order;
  photo: Photo | null;
}): Promise<{ caseId: string }> {
  const photo = input.photo && (await storePhoto(input.photo));
  const { id } = await addCustomerMessage({ ...input, photo });
  await saveFacts(id, null);
  return { caseId: id };
}

export async function draftForCase(_caseId: string): Promise<void> {}

export async function loadExamples(): Promise<void> {}
