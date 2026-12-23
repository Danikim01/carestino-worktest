import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { draftReply, extractFacts } from "./ai.ts";
import type { Photo } from "./ai.ts";
import { addCustomerMessage, getCase, resetAll, saveDraft, saveFacts } from "./db.ts";
import type { Case, Message } from "./db.ts";
import type { Facts, Order } from "./domain.ts";
import { readExamples } from "./examples.ts";
import { namesThirdParty } from "./names.ts";

const UPLOADS_DIR = "data/uploads";
const PHOTO_DIRS = ["data/fotos", UPLOADS_DIR];
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*\.(jpg|png|webp)$/;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_PARALLEL = 4;
const EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const THIRD_PARTY_WARNING = "Se descartó el borrador porque nombraba a otra persona. Escribí la respuesta a mano.";
const DRAFT_FAILED_WARNING = "No se pudo redactar la respuesta. Escribila a mano.";

export const ai = { extractFacts, draftReply };

export function setAi(fake: Partial<typeof ai>): void {
  Object.assign(ai, fake);
}

const logFailure = (step: string, error: unknown) =>
  console.error(`${step} failed:`, error instanceof Error ? error.constructor.name : typeof error);

async function storePhoto({ bytes, mediaType }: Photo): Promise<string> {
  if (!Object.hasOwn(EXTENSIONS, mediaType)) throw new Error("La foto tiene que ser JPG, PNG o WebP.");
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new Error("La foto no puede pesar más de 5 MB.");
  const name = `${randomUUID()}.${EXTENSIONS[mediaType]}`;
  await mkdir(UPLOADS_DIR, { recursive: true });
  await writeFile(join(UPLOADS_DIR, name), bytes);
  return name;
}

export function resolvePhotoPath(name: string): string | null {
  if (!SAFE_NAME.test(name)) return null;
  return PHOTO_DIRS.map((dir) => join(dir, name)).find((path) => existsSync(path)) ?? null;
}

export async function readPhoto(path: string): Promise<Photo> {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase().replace("jpeg", "jpg");
  const mediaType = (Object.keys(EXTENSIONS) as Photo["mediaType"][]).find((type) => EXTENSIONS[type] === extension);
  if (!mediaType) throw new Error("La foto tiene que ser JPG, PNG o WebP.");
  return { bytes: await readFile(path), mediaType };
}

export async function extractFromMessages(
  messages: Message[],
  order: Order,
  riskReviews: Record<string, string> = {},
): Promise<Facts> {
  const photos = await Promise.all(
    messages.flatMap((message) => {
      if (!message.photo) return [];
      const path = resolvePhotoPath(message.photo);
      if (!path) throw new Error("Missing photo");
      return [readPhoto(path)];
    }),
  );
  return ai.extractFacts({ messages, order, photos, riskReviews });
}

export async function mapParallel<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: MAX_PARALLEL }, worker));
  return results;
}

const lastCustomerMessage = (current: Case) => current.messages.findLast((m) => m.author === "customer")?.id;

async function tryExtract(
  messages: Message[],
  order: Order,
  riskReviews?: Record<string, string>,
): Promise<Facts | null> {
  try {
    return await extractFromMessages(messages, order, riskReviews);
  } catch (error) {
    logFailure("extractFacts", error);
    return null;
  }
}

export async function analyze(caseId: string): Promise<void> {
  const before = await getCase(caseId);
  if (!before) return;
  const [full, recent] = await Promise.all([
    tryExtract(before.messages, before.order, before.riskReviews),
    before.unreviewed?.length ? tryExtract(before.unreviewed, before.order) : null,
  ]);
  const riskSeen = recent?.physicalRisk ?? false;
  const facts = full && { ...full, physicalRisk: full.physicalRisk || riskSeen };

  let saved: boolean;
  try {
    saved = await saveFacts(caseId, facts, before.revision, riskSeen);
  } catch (error) {
    logFailure("saveFacts", error);
    saved = await saveFacts(caseId, null, before.revision);
  }
  if (saved) return;
  const after = await getCase(caseId);
  const sameQuestion = after?.id === before.id && lastCustomerMessage(after) === lastCustomerMessage(before);
  if (sameQuestion && after?.analysis === "pending" && after.status !== "resolved") await analyze(caseId);
}

export async function submitMessage(input: {
  caseId?: string;
  customer: string;
  text: string;
  order: Order;
  photo: Photo | null;
}): Promise<{ caseId: string }> {
  if (!input.caseId && !input.customer.trim()) throw new Error("Escribí tu nombre.");
  if (!input.text.trim() && !input.photo) throw new Error("Escribí un mensaje o adjuntá una foto.");
  const photo = input.photo && (await storePhoto(input.photo));
  const { id } = await addCustomerMessage({ ...input, photo });
  await analyze(id);
  return { caseId: id };
}

export async function draftForCase(caseId: string): Promise<void> {
  const before = await getCase(caseId);
  if (!before?.facts || !before.replyOwed) return;
  let draft: string | null = null;
  let warning: string | null = null;
  try {
    draft = await ai.draftReply({ case: before });
    if (namesThirdParty(draft, before.customer, before.facts.thirdPartyNames)) {
      draft = null;
      warning = THIRD_PARTY_WARNING;
    }
  } catch (error) {
    logFailure("draftReply", error);
    warning = DRAFT_FAILED_WARNING;
  }
  await saveDraft(caseId, draft, warning, before.revision);
}

export async function emptyInbox(): Promise<void> {
  const photos = await resetAll();
  await Promise.all(
    photos.filter((name) => SAFE_NAME.test(name)).map((name) => rm(join(UPLOADS_DIR, basename(name)), { force: true })),
  );
}

export async function loadExamples(): Promise<void> {
  const ids = new Set<string>();
  for (const example of await readExamples()) {
    const { id } = await addCustomerMessage({
      messageId: example.id,
      customer: example.customer,
      text: example.text,
      photo: example.photo,
      order: {
        product: example.product,
        price: example.price,
        priceConfirmed: true,
        deliveredAt: example.deliveredAt,
      },
      sentAt: example.sentAt,
      autoGroup: true,
    });
    ids.add(id);
  }
  await mapParallel([...ids], async (id) => {
    if ((await getCase(id))?.analysis !== "done") await analyze(id);
    const current = await getCase(id);
    if (current?.analysis === "done" && !current.draft) await draftForCase(id);
  });
}
