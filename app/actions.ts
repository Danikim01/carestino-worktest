"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { factsSchema } from "../lib/domain.ts";
import {
  THIRD_PARTY_ERROR,
  approve,
  closeCase,
  confirmPrice,
  dismissRisk,
  getCase,
  mergeCases,
  raiseRisk,
  reject,
  requestApproval,
  restartAnalysis,
  saveCase,
  sendReply,
  setActionDone,
  setShipmentStopped,
} from "../lib/db.ts";
import { analyze, draftForCase, emptyInbox as removeAll, loadExamples, submitMessage } from "../lib/pipeline.ts";
import { parseMessage, parseOrder, readPhoto, reasonSchema, replySchema } from "./input.ts";
import { readRole, roleSchema } from "./role.ts";

export type Result = { ok: true } | { ok: false; error: string; missing?: string[]; confirmNames?: boolean };

const fail = (error: string) => ({ ok: false as const, error });
const idSchema = z.uuid();
const revisionSchema = z.number().int().nonnegative();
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

async function onCase(
  caseId: unknown,
  revision: unknown,
  work: (id: string, revision: number) => Promise<Result | void>,
): Promise<Result> {
  const id = idSchema.safeParse(caseId);
  const seen = revisionSchema.safeParse(revision);
  if (!id.success || !(await getCase(id.data))) return fail("No encontramos el caso.");
  if (!seen.success) return fail(SAVE_FAILED);
  try {
    return (await work(id.data, seen.data)) ?? { ok: true };
  } catch (error) {
    console.error(error);
    return fail(messageOf(error));
  } finally {
    refreshTeam();
  }
}

export async function changeRole(role: string): Promise<void> {
  const parsed = roleSchema.parse(role);
  (await cookies()).set("role", parsed, { httpOnly: true, sameSite: "lax", path: "/" });
}

export async function saveCaseData(caseId: string, revision: number, form: FormData): Promise<Result> {
  const rawType = form.get("type");
  const type = factsSchema.shape.type.safeParse(rawType);
  if (rawType && !type.success) return fail("Elegí un tipo de la lista.");
  const order = parseOrder(form);
  if (!order.success) return fail(order.error.issues[0].message);
  const answer = form.get("risk");
  const risk = answer === "yes" ? true : answer === "no" ? false : undefined;
  return onCase(caseId, revision, async (id, seen) => {
    const input = { type: type.success ? type.data : undefined, risk, order: order.data };
    if (await saveCase(id, input, await readRole(), seen)) after(() => draftForCase(id));
  });
}

export async function reply(caseId: string, revision: number, text: string, namesConfirmed = false): Promise<Result> {
  const parsed = replySchema.safeParse(text);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  return onCase(caseId, revision, async (id, seen) => {
    try {
      await sendReply(id, parsed.data, await readRole(), { revision: seen, namesConfirmed: namesConfirmed === true });
    } catch (error) {
      if (error instanceof Error && error.message === THIRD_PARTY_ERROR)
        return { ok: false, error: THIRD_PARTY_ERROR, confirmNames: true };
      throw error;
    }
  });
}

export async function regenerateDraft(caseId: string, revision: number): Promise<Result> {
  return onCase(caseId, revision, (id) => draftForCase(id));
}

export async function reanalyze(caseId: string, revision: number): Promise<Result> {
  return onCase(caseId, revision, async (id, seen) => {
    await restartAnalysis(id, seen);
    await analyze(id);
    after(() => draftForCase(id));
  });
}

export async function markAction(caseId: string, revision: number, done: boolean): Promise<Result> {
  const parsed = z.boolean().safeParse(done);
  if (!parsed.success) return fail(SAVE_FAILED);
  return onCase(caseId, revision, async (id, seen) => setActionDone(id, parsed.data, await readRole(), seen));
}

export async function markShipment(caseId: string, revision: number, stopped: boolean): Promise<Result> {
  const parsed = z.boolean().safeParse(stopped);
  if (!parsed.success) return fail(SAVE_FAILED);
  return onCase(caseId, revision, async (id, seen) => setShipmentStopped(id, parsed.data, await readRole(), seen));
}

export async function confirmCasePrice(caseId: string, revision: number): Promise<Result> {
  return onCase(caseId, revision, async (id, seen) => {
    await confirmPrice(id, await readRole(), seen);
    after(() => draftForCase(id));
  });
}

export async function approveRefund(caseId: string, revision: number): Promise<Result> {
  const role = await readRole();
  if (role !== "manager") return fail(MANAGER_ONLY);
  return onCase(caseId, revision, async (id, seen) => {
    await approve(id, role, seen);
    after(() => draftForCase(id));
  });
}

export async function rejectRefund(caseId: string, revision: number, reason: string): Promise<Result> {
  const role = await readRole();
  if (role !== "manager") return fail(MANAGER_ONLY);
  const parsed = reasonSchema.safeParse(reason);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  return onCase(caseId, revision, async (id, seen) => {
    await reject(id, role, parsed.data, seen);
    after(() => draftForCase(id));
  });
}

export async function requestRefundApproval(caseId: string, revision: number): Promise<Result> {
  return onCase(caseId, revision, async (id, seen) => requestApproval(id, await readRole(), seen));
}

async function changeRisk(change: typeof dismissRisk, caseId: string, revision: number, reason: string) {
  const parsed = reasonSchema.safeParse(reason);
  if (!parsed.success) return fail(parsed.error.issues[0].message);
  return onCase(caseId, revision, async (id, seen) => {
    await change(id, await readRole(), parsed.data, seen);
    after(() => draftForCase(id));
  });
}

export async function dismissCaseRisk(caseId: string, revision: number, reason: string): Promise<Result> {
  return changeRisk(dismissRisk, caseId, revision, reason);
}

export async function raiseCaseRisk(caseId: string, revision: number, reason: string): Promise<Result> {
  return changeRisk(raiseRisk, caseId, revision, reason);
}

export async function mergeDuplicate(
  sourceId: string,
  targetId: string,
  seenSource: number,
  seenTarget: number,
): Promise<Result> {
  const target = idSchema.safeParse(targetId);
  const targetRevision = revisionSchema.safeParse(seenTarget);
  if (!target.success || !targetRevision.success) return fail("No encontramos el caso.");
  return onCase(sourceId, seenSource, async (id, seen) => {
    await mergeCases(id, target.data, await readRole(), { source: seen, target: targetRevision.data });
    after(async () => {
      await analyze(target.data);
      await draftForCase(target.data);
    });
  });
}

export async function close(caseId: string, revision: number): Promise<Result> {
  return onCase(caseId, revision, async (id, seen) => {
    const result = await closeCase(id, await readRole(), seen);
    if (!result.ok) return { ...result, error: "Todavía no se puede cerrar." };
  });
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
  await removeAll();
  refreshTeam();
  return { ok: true };
}
