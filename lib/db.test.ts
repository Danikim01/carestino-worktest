import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  addCustomerMessage,
  approve,
  closeCase,
  getCase,
  listCases,
  resetAll,
  saveDraft,
  saveFacts,
  sendReply,
  setActionDone,
  setType,
  updateOrder,
} from "./db.ts";
import type { Facts, Order } from "./domain.ts";

process.env.DB_PATH = ":memory:";

beforeEach(resetAll);

const order = (over: Partial<Order> = {}): Order => ({
  product: "Cochecito",
  price: 150000,
  deliveredAt: "2027-03-10 16:00",
  ...over,
});

const facts = (over: Partial<Facts> = {}): Facts => ({
  type: "cancellation",
  physicalRisk: false,
  missingInfo: [],
  customerDeadline: null,
  purchaseDate: null,
  photoFindings: null,
  thirdPartyNames: [],
  batch: null,
  policyTopics: [],
  summary: "Resumen",
  ...over,
});

const add = (over: Partial<Parameters<typeof addCustomerMessage>[0]> = {}) =>
  addCustomerMessage({ customer: "Nora Quiroga", text: "Hola", photo: null, order: order(), ...over });

const read = async (id: string) => (await getCase(id))!;

async function readyToClose(over: Partial<Order> = {}) {
  const { id } = await add({ order: order(over) });
  await saveFacts(id, facts());
  await sendReply(id, "Lo revisamos");
  await setActionDone(id, true);
  return id;
}

test("two messages from Nora about the same product make one case", async () => {
  const first = await add({ messageId: "R-05", sentAt: "2027-03-09 21:15" });
  const second = await add({
    customer: "  nora   QUIRÓGA ",
    order: order({ product: " cochécito " }),
    text: "Sigo esperando",
  });
  assert.equal(second.id, first.id);
  assert.equal(second.ref, "R-05");
  assert.deepEqual(second.messages.map((m) => m.text), ["Hola", "Sigo esperando"]);
  assert.equal(second.messages[0].sentAt, "2027-03-09 21:15");
  assert.equal(second.messages[1].sentAt, "2027-03-10 09:00");
  assert.equal((await listCases()).length, 1);
});

test("another product or no product makes a separate case with its own ref", async () => {
  const first = await add();
  const other = await add({ order: order({ product: "Silla" }) });
  const none = await add({ order: order({ product: null }) });
  const noneAgain = await add({ order: order({ product: null }) });
  assert.equal(new Set([first.id, other.id, none.id, noneAgain.id]).size, 4);
  assert.deepEqual([first.ref, other.ref, none.ref, noneAgain.ref], ["N-01", "N-02", "N-03", "N-04"]);
});

test("caseId appends regardless of name and product, unknown id throws", async () => {
  const first = await add();
  const appended = await add({ caseId: first.id, customer: "Otra", order: order({ product: "Silla" }) });
  assert.equal(appended.id, first.id);
  assert.equal(appended.messages.length, 2);
  assert.equal(appended.customer, "Nora Quiroga");
  assert.equal(appended.order.product, "Cochecito");
  await assert.rejects(add({ caseId: "nope" }), /No existe/);
});

test("a new message resets analysis and draft, and reopens a resolved case", async () => {
  const id = await readyToClose({ price: 1000 });
  await saveDraft(id, "Borrador", "Aviso");
  assert.deepEqual(await closeCase(id), { ok: true });
  assert.notEqual((await add()).id, id);
  const reopened = await add({ caseId: id });
  assert.equal(reopened.status, "open");
  assert.equal(reopened.analysis, "pending");
  assert.equal(reopened.actionDone, false);
  assert.equal(reopened.approved, false);
  assert.equal(reopened.draft, null);
  assert.equal(reopened.draftWarning, null);
});

test("a repeated messageId is ignored", async () => {
  const first = await add({ messageId: "R-01" });
  const again = await add({ messageId: "R-01", text: "Otra vez" });
  assert.equal(again.id, first.id);
  assert.equal(again.messages.length, 1);
  assert.equal((await listCases()).length, 1);
});

test("order fields fill in missing data without erasing or replacing known data", async () => {
  const first = await add({ order: order({ price: null }) });
  const filled = await add({ order: order({ price: 5000, deliveredAt: null }) });
  assert.deepEqual(filled.order, order({ price: 5000 }));
  const kept = await add({ caseId: first.id, order: { product: null, price: 1, deliveredAt: null } });
  assert.deepEqual(kept.order, order({ price: 5000 }));
});

test("saveFacts stores facts or marks the analysis failed", async () => {
  const { id } = await add();
  await saveFacts(id, facts());
  assert.equal((await read(id)).analysis, "done");
  assert.deepEqual((await read(id)).facts, facts());
  await saveFacts(id, null);
  const failed = await read(id);
  assert.equal(failed.analysis, "failed");
  assert.deepEqual(failed.facts, facts());
  assert.equal(failed.verdict.priority, "due_today");
  assert.equal(failed.verdict.reason, "Revisar a mano");
});

test("a failed analysis without earlier facts is due today", async () => {
  const { id } = await add();
  await saveFacts(id, null);
  const failed = await read(id);
  assert.equal(failed.facts, null);
  assert.equal(failed.verdict.reason, "Revisar a mano");
});

test("a failed analysis raises a low case and never lowers a risk", async () => {
  const low = await add();
  await saveFacts(low.id, facts({ type: "praise_or_question" }));
  await saveFacts(low.id, null);
  assert.equal((await read(low.id)).verdict.priority, "due_today");
  const risk = await add({ order: order({ product: "Silla" }) });
  await saveFacts(risk.id, facts({ type: "failure", physicalRisk: true }));
  await saveFacts(risk.id, null);
  assert.equal((await read(risk.id)).verdict.priority, "risk");
});

test("a new message and its analysis do not erase a known risk", async () => {
  const { id } = await add();
  await saveFacts(id, facts({ type: "failure", physicalRisk: true }));
  assert.equal((await add({ caseId: id })).verdict.priority, "risk");
  await saveFacts(id, facts({ type: "praise_or_question" }));
  assert.equal((await read(id)).verdict.priority, "risk");
});

test("setType creates minimal facts, clears the draft and keeps existing facts", async () => {
  const { id } = await add();
  await saveFacts(id, null);
  await saveDraft(id, "Borrador", null);
  await setType(id, "return");
  const typed = await read(id);
  assert.equal(typed.analysis, "done");
  assert.equal(typed.draft, null);
  assert.deepEqual(typed.facts, facts({ type: "return", summary: "" }));
  await saveFacts(id, facts({ batch: "L-27" }));
  await setType(id, "failure");
  assert.equal((await read(id)).facts?.batch, "L-27");
});

test("close is blocked for each missing condition", async () => {
  const { id } = await add({ order: order({ price: 1000 }) });
  const missing = async () => {
    const result = await closeCase(id);
    return result.ok ? [] : result.missing;
  };
  assert.equal((await missing()).length, 3);
  await saveFacts(id, facts());
  assert.equal((await missing()).length, 2);
  await sendReply(id, "Listo");
  assert.deepEqual(await missing(), ["Marcar la acción como hecha"]);
  await setActionDone(id, true);
  assert.deepEqual(await closeCase(id), { ok: true });
  assert.equal((await read(id)).status, "resolved");
  assert.deepEqual(await closeCase(id), { ok: true });
});

test("an unclassified case cannot close", async () => {
  const { id } = await add();
  await saveFacts(id, null);
  await sendReply(id, "Listo");
  await setActionDone(id, true);
  assert.deepEqual(await closeCase(id), { ok: false, missing: ["Clasificar el caso"] });
});

test("a reply before the latest customer message does not count", async () => {
  const id = await readyToClose({ price: 1000 });
  await add({ caseId: id });
  await setActionDone(id, true);
  assert.deepEqual(await closeCase(id), { ok: false, missing: ["Responder el último mensaje"] });
});

test("sendReply rejects blank text", async () => {
  const { id } = await add();
  await assert.rejects(sendReply(id, "  "), /vac/);
  assert.equal((await read(id)).messages.length, 1);
});

test("a 150000 cancellation waits for the manager, then closes", async () => {
  const id = await readyToClose();
  const blocked = await closeCase(id);
  assert.equal(blocked.ok, false);
  assert.equal((await read(id)).status, "awaiting_approval");
  await assert.rejects(approve(id, "agent"), /Solo la persona encargada puede aprobar\./);
  assert.equal((await read(id)).approved, false);
  await approve(id, "manager");
  assert.equal((await read(id)).status, "open");
  assert.deepEqual(await closeCase(id), { ok: true });
});

test("approval is void after a type or price change", async () => {
  const { id } = await add();
  await saveFacts(id, facts());
  const approved = async () => {
    await approve(id, "manager");
    assert.equal((await read(id)).approved, true);
  };
  const isVoid = async () => assert.equal((await read(id)).approved, false);

  await approved();
  await saveFacts(id, facts({ summary: "Otro" }));
  await updateOrder(id, order({ deliveredAt: null }));
  assert.equal((await read(id)).approved, true);
  await setType(id, "return");
  await isVoid();
  await approved();
  await saveFacts(id, facts());
  await isVoid();
  await approved();
  await updateOrder(id, order({ price: 200000 }));
  await isVoid();
  await updateOrder(id, order({ price: null }));
  await approved();
  await add({ caseId: id });
  await isVoid();
});

test("awaiting_approval ends when approval is no longer needed", async () => {
  const id = await readyToClose();
  await closeCase(id);
  await updateOrder(id, order({ price: 1000 }));
  assert.equal((await read(id)).status, "open");
});

test("list sorts by priority with resolved cases last", async () => {
  const resolved = await readyToClose({ product: "A", price: 1000 });
  await closeCase(resolved);
  const low = await add({ order: order({ product: "B" }) });
  await saveFacts(low.id, facts({ type: "praise_or_question" }));
  const risk = await add({ order: order({ product: "C" }) });
  await saveFacts(risk.id, facts({ type: "failure", physicalRisk: true }));
  assert.deepEqual((await listCases()).map((c) => c.id), [risk.id, low.id, resolved]);
});
