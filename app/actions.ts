"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { factsSchema } from "../lib/domain.ts";
import {
  approve,
  closeCase,
  dismissRisk,
  getCase,
  mergeCases,
  reject,
  requestApproval,
  resetAll,
  saveDraft,
  sendReply,
  setActionDone,
  setShipmentStopped,
  setType,
  updateOrder,
} from "../lib/db.ts";
import { analyze, draftForCase, loadExamples, submitMessage } from "../lib/pipeline.ts";
import { parseMessage, parseOrder, readPhoto, reasonSchema, replySchema } from "./input.ts";
import { readRole, roleSchema } from "./role.ts";

export type Result = { ok: true } | { ok: false; error: string };

const fail = (error: string) => ({ ok: false as const, error });
const idSchema = z.uuid();
const MANAGER_ONLY = "Solo la persona encargada puede aprobar o rechazar devoluciones.";
const SAVE_FAILED = "No pudimos guardar el cambio. Probá de nuevo.";

const messageOf = (error: unknown) => (error instanceof Error && !("code" in error) ? error.message : SAVE_FAILED);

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

const refreshTeam = () => revalidatePath("/", "layout");

async function onOpenCase(caseId: unknown, work: (id: string) => Promise<Result | void>): Promise<Result> {
  const id = idSchema.safeParse(caseId);
  const found = id.success ? await getCase(id.data) : null;
  if (!found) return fail("No encontramos el caso.");
  if (found.status === "resolved") return fail("El caso ya está resuelto.");
  try {
    const result = await work(found.id);
    refreshTeam();
    return result ?? { ok: true };
  } catch (error) {
    console.error(error);
    return fail(messageOf(error));
  }
}

export async function changeRole(role: string): Promise<void> {
  const parsed = roleSchema.parse(role);
  (await cookies()).set("role", parsed, { httpOnly: true, sameSite: "lax", path: "/" });
}

export async function saveCaseData(caseId: string, form: FormData): Promise<Result> {
  const rawType = form.get("type");
  const type = factsSchema.shape.type.safeParse(rawType);
  if (rawType && !type.success) return fail("Elegí un tipo de la lista.");
  const order = parseOrder(form);
  if (!order.success) return fail(order.error.issues[0].message);
  return onOpenCase(caseId, async (id) => {
    const current = (await getCase(id))!;
    const typeChanged = type.success && type.data !== current.facts?.type;
    const orderChanged = (["product", "price", "deliveredAt"] as const).some(
      (key) => order.data[key] !== current.order[key],
    );
    if (!typeChanged && !orderChanged) return;
    const role = await readRole();
    if (typeChanged) await setType(id, type.data, role);
    if (orderChanged) await updateOrder(id, order.data, role);
    await saveDraft(id, null, null);
    after(() => draftForCase(id));
  });
}

export async function reply(caseId: string, text: string): Promise<Result> {
  const parsed = replySchema.safeParse(text);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  return onOpenCase(caseId, async (id) => sendReply(id, parsed.data, await readRole()));
}

export async function regenerateDraft(caseId: string): Promise<Result> {
  return onOpenCase(caseId, (id) => draftForCase(id));
}

export async function markAction(caseId: string, done: boolean): Promise<Result> {
  const parsed = z.boolean().safeParse(done);
  if (!parsed.success) return fail(SAVE_FAILED);
  return onOpenCase(caseId, async (id) => setActionDone(id, parsed.data, await readRole()));
}

export async function markShipment(caseId: string, stopped: boolean): Promise<Result> {
  const parsed = z.boolean().safeParse(stopped);
  if (!parsed.success) return fail(SAVE_FAILED);
  return onOpenCase(caseId, async (id) => setShipmentStopped(id, parsed.data, await readRole()));
}

export async function approveRefund(caseId: string): Promise<Result> {
  const role = await readRole();
  if (role !== "manager") return fail(MANAGER_ONLY);
  return onOpenCase(caseId, async (id) => {
    await approve(id, role);
    after(() => draftForCase(id));
  });
}

export async function rejectRefund(caseId: string, reason: string): Promise<Result> {
  const role = await readRole();
  if (role !== "manager") return fail(MANAGER_ONLY);
  const parsed = reasonSchema.safeParse(reason);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  return onOpenCase(caseId, async (id) => {
    await reject(id, role, parsed.data);
    after(() => draftForCase(id));
  });
}

export async function requestRefundApproval(caseId: string): Promise<Result> {
  return onOpenCase(caseId, async (id) => requestApproval(id, await readRole()));
}

export async function dismissCaseRisk(caseId: string, reason: string, seenMessageId: string): Promise<Result> {
  const seen = z.string().min(1).max(100).safeParse(seenMessageId);
  if (!seen.success) return fail(SAVE_FAILED);
  const parsed = reasonSchema.safeParse(reason);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  return onOpenCase(caseId, async (id) => {
    await dismissRisk(id, await readRole(), parsed.data, seen.data);
    after(() => draftForCase(id));
  });
}

export async function mergeDuplicate(sourceId: string, targetId: string): Promise<Result> {
  const target = idSchema.safeParse(targetId);
  if (!target.success) return fail("No encontramos el caso.");
  return onOpenCase(sourceId, async () => {
    await mergeCases(idSchema.parse(sourceId), target.data, await readRole());
    after(async () => {
      await analyze(target.data);
      await draftForCase(target.data);
    });
  });
}

export async function close(caseId: string): Promise<{ ok: true } | { ok: false; error: string; missing?: string[] }> {
  const id = idSchema.safeParse(caseId);
  if (!id.success || !(await getCase(id.data))) return fail("No encontramos el caso.");
  const result = await closeCase(id.data, await readRole());
  refreshTeam();
  return result.ok ? result : { ...result, error: "Todavía no se puede cerrar." };
}

export async function loadAllExamples(): Promise<Result> {
  try {
    await loadExamples();
  } catch (error) {
    console.error(error);
    return fail("No pudimos cargar los ejemplos. Probá de nuevo.");
  } finally {
    refreshTeam();
  }
  return { ok: true };
}

export async function emptyInbox(): Promise<Result> {
  await resetAll();
  refreshTeam();
  return { ok: true };
}
