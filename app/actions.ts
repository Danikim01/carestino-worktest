"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getCase } from "../lib/db.ts";
import { draftForCase, submitMessage } from "../lib/pipeline.ts";
import { parseMessage, parseOrder, readPhoto } from "./input.ts";

export type Result = { ok: true } | { ok: false; error: string };

const fail = (error: string) => ({ ok: false as const, error });
const idSchema = z.uuid();

export async function sendMessage(form: FormData): Promise<{ ok: true; caseId: string } | { ok: false; error: string }> {
  const rawCaseId = form.get("caseId");
  let existing = null;
  if (rawCaseId !== null) {
    const id = idSchema.safeParse(rawCaseId);
    existing = id.success ? await getCase(id.data) : null;
    if (!existing) return fail("No encontramos tu caso. Empezá uno nuevo desde el inicio.");
    form.set("customer", existing.customer);
  }
  const message = parseMessage(form);
  if (!message.success) return fail(message.error.issues[0].message);
  const order = parseOrder(form);
  if (!order.success) return fail(order.error.issues[0].message);
  const photo = await readPhoto(form.get("photo"));
  if (!photo.success) return fail(photo.error);

  let caseId: string;
  try {
    ({ caseId } = await submitMessage({
      ...message.data,
      caseId: existing?.id,
      order: order.data,
      photo: photo.photo,
    }));
  } catch (error) {
    console.error(error);
    return fail("No pudimos guardar tu mensaje. Probá de nuevo en un momento.");
  }
  after(() => draftForCase(caseId));
  revalidatePath(`/caso/${caseId}`);
  revalidatePath("/equipo", "layout");
  return { ok: true, caseId };
}
