import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, test } from "node:test";
import {
  addCustomerMessage,
  approve,
  closeCase,
  dismissRisk,
  getCase,
  listCases,
  listEvents,
  mergeCases,
  reject,
  requestApproval,
  resetAll,
  saveDraft,
  saveFacts,
  sendReply,
  setActionDone,
  setShipmentStopped,
  setType,
  updateOrder,
} from "./db.ts";
import type { Facts, Order } from "./domain.ts";

process.env.DB_PATH = ":memory:";

beforeEach(resetAll);

const order = (over: Partial<Order> = {}): Order => ({
  product: "Cochecito",
  price: 150000,
  priceConfirmed: true,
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
  await setShipmentStopped(id, true);
  if (!(await read(id)).verdict.needsApproval) await setActionDone(id, true);
  return id;
}

test("two example messages from Nora about the same product make one case", async () => {
  const first = await add({ messageId: "R-05", sentAt: "2027-03-09 21:15", autoGroup: true });
  const second = await add({
    autoGroup: true,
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
  assert.equal(reopened.refundDecision.status, "pending");
  assert.equal(reopened.shipmentStopped, false);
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

test("example messages fill in missing data, follow-ups never touch the order", async () => {
  const first = await add({ messageId: "R-05", autoGroup: true, order: order({ price: null }) });
  const filled = await add({ autoGroup: true, order: order({ price: 5000, deliveredAt: null }) });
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
  await setType(id, "return", "agent", false);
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
  assert.equal((await missing()).length, 3);
  await sendReply(id, "Listo");
  assert.deepEqual(await missing(), ["Marcar el envío como frenado", "Marcar la devolución como hecha"]);
  await setShipmentStopped(id, true);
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
  await saveFacts(id, facts());
  assert.deepEqual(await closeCase(id), {
    ok: false,
    missing: ["Responder el último mensaje", "Marcar la devolución como hecha"],
  });
});

test("sendReply rejects blank text", async () => {
  const { id } = await add();
  await assert.rejects(sendReply(id, "  "), /vac/);
  assert.equal((await read(id)).messages.length, 1);
});

test("a 150000 cancellation waits for the manager, then needs a new reply and the refund mark", async () => {
  const id = await readyToClose();
  assert.equal((await closeCase(id)).ok, false);
  assert.equal((await read(id)).status, "awaiting_approval");
  await assert.rejects(approve(id, "agent"), /persona encargada/);
  await assert.rejects(reject(id, "agent", "No"), /persona encargada/);
  await assert.rejects(setActionDone(id, true), /aprob/);
  assert.equal((await read(id)).refundDecision.status, "pending");
  await approve(id, "manager");
  assert.equal((await read(id)).status, "open");
  assert.deepEqual(await closeCase(id), {
    ok: false,
    missing: ["Avisarle al cliente la decisión", "Marcar la devolución como hecha"],
  });
  await sendReply(id, "Aprobada");
  await setActionDone(id, true);
  assert.deepEqual(await closeCase(id), { ok: true });
});

test("a rejected refund needs a reason, a new reply and no marks", async () => {
  const { id } = await add({ order: order({ price: 310000 }) });
  await saveFacts(id, facts({ type: "return" }));
  await sendReply(id, "Lo revisamos");
  await assert.rejects(reject(id, "manager", "  "), /motivo/);
  await reject(id, "manager", "Fuera de plazo");
  const rejected = await read(id);
  assert.deepEqual(rejected.refundDecision, { status: "rejected", reason: "Fuera de plazo" });
  assert.equal(rejected.replyOwed, true);
  await assert.rejects(setActionDone(id, true), /aprob/);
  assert.deepEqual(await closeCase(id), { ok: false, missing: ["Avisarle al cliente la decisión"] });
  await sendReply(id, "No podemos devolverlo");
  assert.deepEqual(await closeCase(id), { ok: true });
});

test("a decision is only valid when the refund needs approval", async () => {
  const { id } = await add({ order: order({ price: 100000 }) });
  await saveFacts(id, facts({ type: "return" }));
  await assert.rejects(approve(id, "manager"), /no necesita/);
  await assert.rejects(reject(id, "manager", "x"), /no necesita/);
  await assert.rejects(requestApproval(id), /no necesita/);
});

test("a refund already marked as done cannot be rejected", async () => {
  const id = await readyToClose();
  await approve(id, "manager");
  await setActionDone(id, true);
  await assert.rejects(reject(id, "manager", "x"), /hecha/);
});

test("approval is void after a type, price or relevant fact change", async () => {
  const { id } = await add();
  await saveFacts(id, facts());
  const approved = async () => {
    await approve(id, "manager");
    assert.equal((await read(id)).refundDecision.status, "approved");
  };
  const isVoid = async () => assert.equal((await read(id)).refundDecision.status, "pending");

  await approved();
  await saveFacts(id, facts({ summary: "Otro" }));
  await setActionDone(id, true);
  await setType(id, "return");
  await isVoid();
  assert.equal((await read(id)).actionDone, false);
  await approved();
  await saveFacts(id, facts());
  await isVoid();
  await approved();
  await saveFacts(id, facts({ physicalRisk: true }));
  await isVoid();
  await approved();
  await updateOrder(id, order({ price: 200000 }));
  await isVoid();
});

test("the team can ask for the approval without closing", async () => {
  const { id } = await add();
  await saveFacts(id, facts());
  await requestApproval(id);
  assert.equal((await read(id)).status, "awaiting_approval");
  await requestApproval(id);
  assert.equal((await listEvents(id)).filter((e) => e.kind === "approval_requested").length, 1);
});

test("the shipment can be marked stopped before the decision, and is not demanded after the cutoff", async () => {
  const { id } = await add();
  await saveFacts(id, facts());
  await setShipmentStopped(id, true);
  assert.equal((await read(id)).shipmentStopped, true);
  const late = await add({ order: order({ price: 1000, deliveredAt: "2027-03-09 16:00" }) });
  await saveFacts(late.id, facts());
  await sendReply(late.id, "Ya salió");
  await setActionDone(late.id, true);
  assert.deepEqual(await closeCase(late.id), { ok: true });
});

test("history records each decision with role, real time and detail", async () => {
  const { id } = await add();
  await saveFacts(id, facts());
  await setType(id, "return");
  await updateOrder(id, order({ price: 310000 }), "agent");
  await saveDraft(id, "Borrador IA", null);
  await sendReply(id, "Texto editado", "agent");
  await requestApproval(id, "agent");
  await approve(id, "manager");
  await saveDraft(id, "Aprobada", null);
  await sendReply(id, "Aprobada", "manager");
  await setActionDone(id, true, "agent");
  await closeCase(id, "agent");
  await add({ caseId: id });
  const events = await listEvents(id);
  assert.deepEqual(
    events.map((e) => [e.kind, e.role]),
    [
      ["type_changed", "agent"],
      ["order_edited", "agent"],
      ["reply_sent", "agent"],
      ["approval_requested", "agent"],
      ["approved", "manager"],
      ["reply_sent", "manager"],
      ["action_marked", "agent"],
      ["closed", "agent"],
      ["reopened", "customer"],
    ],
  );
  assert.deepEqual([events[2].detail, events[2].draft], ["Texto editado", "Borrador IA"]);
  assert.deepEqual([events[5].detail, events[5].draft], ["Aprobada", "Aprobada"]);
  assert.match(events[1].detail, /150000.*310000/);
  const now = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Argentina/Buenos_Aires",
    dateStyle: "short",
  }).format(new Date());
  assert.ok(events.every((e) => e.at.startsWith(now) && !e.at.startsWith("2027-03-10")));
});

test("a dismissed risk needs a reason, survives a failed analysis and marks older messages reviewed", async () => {
  const { id } = await add({ order: order({ price: 1000 }) });
  await saveFacts(id, facts({ type: "failure", physicalRisk: true }));
  assert.equal((await read(id)).unreviewed, null);
  await assert.rejects(dismissRisk(id, "agent", " "), /motivo/);
  await dismissRisk(id, "agent", "Es una costura decorativa");
  assert.equal((await read(id)).verdict.priority, "normal");
  assert.deepEqual((await read(id)).unreviewed, []);
  await saveFacts(id, null);
  assert.equal((await read(id)).verdict.priority, "due_today");
  assert.equal((await read(id)).facts?.physicalRisk, false);
  await add({ caseId: id, text: "Nuevo" });
  assert.deepEqual((await read(id)).unreviewed?.map((m) => m.text), ["Nuevo"]);
  assert.match((await listEvents(id))[0].detail, /costura/);
  await assert.rejects(dismissRisk(id, "agent", "x"), /riesgo/);
});

test("a risk cannot be dismissed over a message that was not read yet", async () => {
  const { id } = await add();
  await saveFacts(id, facts({ type: "failure", physicalRisk: true }));
  const { revision } = await read(id);
  await add({ caseId: id, text: "Se soltó la rueda" });
  await assert.rejects(dismissRisk(id, "agent", "Adorno"), /leyendo/);
  await saveFacts(id, facts({ type: "failure", physicalRisk: true }));
  await assert.rejects(dismissRisk(id, "agent", "Adorno", revision), /cambió/);
  await dismissRisk(id, "agent", "Adorno", (await read(id)).revision);
  assert.equal((await read(id)).facts?.physicalRisk, false);
});

test("web messages never join another case, the team sees the duplicate and merges it", async () => {
  const older = await add({ text: "Primero", order: order({ price: null }) });
  await saveFacts(older.id, facts());
  const newer = await add({ customer: "nora quiroga", text: "Segundo" });
  assert.notEqual(newer.id, older.id);
  assert.equal(newer.messages.length, 1);
  assert.deepEqual(newer.duplicateOf, { id: older.id, ref: older.ref, revision: (await read(older.id)).revision });
  assert.equal((await read(older.id)).duplicateOf, null);
  await saveFacts(newer.id, facts({ type: "failure", physicalRisk: true }));
  await add({ caseId: older.id, text: "Tercero" });

  await mergeCases(newer.id, older.id, "agent");
  const merged = await read(newer.id);
  assert.equal(merged.id, older.id);
  assert.deepEqual(merged.messages.map((m) => m.text), ["Primero", "Segundo", "Tercero"]);
  assert.equal(merged.analysis, "pending");
  assert.equal(merged.facts?.physicalRisk, true);
  assert.equal(merged.replyOwed, true);
  assert.equal(merged.order.price, 150000);
  assert.equal((await listCases()).length, 1);
  assert.equal((await listEvents(older.id)).at(-1)?.kind, "merged");
  assert.equal((await add({ caseId: newer.id, text: "Cuarto" })).id, older.id);
});

test("merge rejects itself, another name, the wrong direction, resolved and merged cases", async () => {
  const a = await add();
  const b = await add();
  const c = await add({ customer: "Otra Persona" });
  await assert.rejects(mergeCases(a.id, a.id, "agent"), /mismo/);
  await assert.rejects(mergeCases(c.id, a.id, "agent"), /nombre/);
  await assert.rejects(mergeCases(a.id, b.id, "agent"), /antiguo/);
  const done = await readyToClose({ price: 1000, product: "Silla" });
  await closeCase(done);
  const d = await add({ order: order({ product: "Silla" }) });
  assert.equal(d.duplicateOf, null);
  await assert.rejects(mergeCases(d.id, done, "agent"), /resuelto/);
  await mergeCases(b.id, a.id, "agent");
  await assert.rejects(mergeCases(b.id, a.id, "agent"), /mismo|unido/);
});

test("example grouping never joins a web case", async () => {
  const web = await add();
  const example = await add({ messageId: "R-01", autoGroup: true });
  assert.notEqual(example.id, web.id);
});

test("an old database is migrated in place", async () => {
  const dir = mkdtempSync(join(tmpdir(), "claims-"));
  const path = join(dir, "old.db");
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE cases (id TEXT PRIMARY KEY, ref TEXT NOT NULL, customer TEXT NOT NULL, customer_key TEXT NOT NULL,
      product TEXT, product_key TEXT, price INTEGER, delivered_at TEXT, analysis TEXT NOT NULL DEFAULT 'pending',
      facts TEXT, draft TEXT, draft_warning TEXT, action_done INTEGER NOT NULL DEFAULT 0,
      approved INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open');
    CREATE TABLE messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      case_id TEXT NOT NULL REFERENCES cases(id), author TEXT NOT NULL, text TEXT NOT NULL, photo TEXT, sent_at TEXT NOT NULL);
    INSERT INTO cases (id, ref, customer, customer_key, approved) VALUES ('x', 'N-01', 'Ana', 'ana', 1);
    INSERT INTO messages (id, case_id, author, text, sent_at) VALUES ('N-01', 'x', 'customer', 'Hola', '2027-03-10 09:00');
  `);
  old.close();
  const shared = globalThis as Record<string, unknown>;
  const memory = shared.claimsStore;
  shared.claimsStore = undefined;
  process.env.DB_PATH = path;
  try {
    assert.equal((await read("x")).refundDecision.status, "approved");
    await add({ caseId: "x" });
    assert.equal((await read("x")).messages.length, 2);
  } finally {
    process.env.DB_PATH = ":memory:";
    shared.claimsStore = memory;
    rmSync(dir, { recursive: true });
  }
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
