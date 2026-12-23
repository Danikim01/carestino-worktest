import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, test } from "node:test";
import { customerView } from "../app/customer-view.ts";
import { GET } from "../app/fotos/[name]/route.ts";
import {
  addCustomerMessage,
  approve,
  closeCase,
  confirmPrice,
  dismissRisk,
  getCase,
  listEvents,
  mergeCases,
  raiseRisk,
  resetAll,
  restartAnalysis,
  saveCase,
  saveDraft,
  saveFacts,
  sendReply,
  setActionDone,
  setShipmentStopped,
  setType,
  updateOrder,
} from "./db.ts";
import { NOW } from "./domain.ts";
import type { Facts, Order } from "./domain.ts";
import { explainCase } from "./explain.ts";
import { analyze, emptyInbox, setAi, submitMessage } from "./pipeline.ts";
import { evaluate } from "./rules.ts";

process.env.DB_PATH = ":memory:";

const STALE = /El caso cambió mientras lo mirabas/;

const order = (over: Partial<Order> = {}): Order => ({
  product: "Cochecito",
  price: 150000,
  priceConfirmed: true,
  deliveredAt: null,
  ...over,
});

const facts = (over: Partial<Facts> = {}): Facts => ({
  type: "return",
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

const read = async (id: string) => (await getCase(id))!;

async function make(over: Partial<Order> = {}, known: Partial<Facts> | null = {}, customer = "Ana") {
  const { id } = await addCustomerMessage({ customer, text: "Hola", photo: null, order: order(over) });
  if (known) await saveFacts(id, facts(known));
  return id;
}

const follow = (id: string, text = "Otra cosa", over: Partial<Order> = {}) =>
  addCustomerMessage({ caseId: id, customer: "Ana", text, photo: null, order: order(over) });

async function answeredAndDone(id: string) {
  await sendReply(id, "ok");
  await setActionDone(id, true);
}

const missingOf = async (id: string) => {
  const result = await closeCase(id);
  return result.ok ? [] : result.missing;
};

beforeEach(async () => {
  await resetAll();
  setAi({ extractFacts: async () => facts(), draftReply: async () => "Borrador" });
});

test("1: a case cannot close while the last message is still being read", async () => {
  const id = await make({}, { type: "praise_or_question" });
  await follow(id);
  await answeredAndDone(id);
  assert.match((await missingOf(id)).join(), /leyendo/);
});

test("1: an analysis never changes a resolved case", async () => {
  const id = await make({ price: 1000 });
  await answeredAndDone(id);
  assert.deepEqual(await closeCase(id), { ok: true });
  await saveFacts(id, facts({ physicalRisk: true }));
  assert.equal((await read(id)).facts?.physicalRisk, false);
});

test("2: every team change is refused on a resolved case and on a stale revision", async () => {
  const id = await make({ price: 1000 });
  const seen = (await read(id)).revision;
  await updateOrder(id, order({ price: 250000 }));
  await assert.rejects(closeCase(id, "agent", seen), STALE);
  await assert.rejects(saveCase(id, { order: order() }, "agent", seen), STALE);
  await updateOrder(id, order({ price: 1000 }));
  await answeredAndDone(id);
  await closeCase(id);
  for (const change of [
    () => updateOrder(id, order({ price: 250000 })),
    () => setType(id, "failure"),
    () => sendReply(id, "x"),
    () => setActionDone(id, false),
    () => setShipmentStopped(id, true),
    () => raiseRisk(id, "agent", "x"),
  ])
    await assert.rejects(change(), /resuelto/);
});

test("2: type and order are saved together or not at all", async () => {
  const id = await make();
  const seen = (await read(id)).revision;
  await follow(id);
  await assert.rejects(saveCase(id, { type: "failure", order: order({ price: 5 }) }, "agent", seen), STALE);
  assert.equal((await read(id)).facts?.type, "return");
  assert.equal((await read(id)).order.price, 150000);
});

test("3: merging different prices or delivery dates is refused, a merge voids the decision and marks", async () => {
  const older = await make({ price: 90000 });
  const newer = await make({ price: 310000 });
  await assert.rejects(mergeCases(newer, older), /precio/i);
  await updateOrder(newer, order({ price: 90000, deliveredAt: "2027-03-01 10:00" }));
  await updateOrder(older, order({ price: 90000, deliveredAt: "2027-03-02 10:00" }));
  await assert.rejects(mergeCases(newer, older), /entrega/i);
  const a = await make({}, {}, "Bea");
  const b = await make({}, {}, "Bea");
  await approve(a, "manager");
  await answeredAndDone(a);
  await mergeCases(b, a);
  assert.equal((await read(a)).refundDecision.status, "pending");
  assert.equal((await read(a)).actionDone, false);
});

test("4: a follow-up message cannot fill in the order", async () => {
  const id = await make({ price: null });
  await follow(id, "Va el precio", { price: 0, deliveredAt: "2027-03-11 10:00" });
  assert.equal((await read(id)).order.price, null);
  assert.equal((await read(id)).order.deliveredAt, null);
});

test("5: approval and marks are void after a new message, product change or dismissal", async () => {
  const id = await make({}, { physicalRisk: true });
  const ready = async () => {
    await approve(id, "manager");
    await setActionDone(id, true);
  };
  const isVoid = async () => {
    assert.equal((await read(id)).refundDecision.status, "pending");
    assert.equal((await read(id)).actionDone, false);
  };
  await approve(id, "manager");
  await follow(id);
  await isVoid();
  await saveFacts(id, facts({ physicalRisk: true }));
  await ready();
  await updateOrder(id, order({ product: "Silla" }));
  await isVoid();
  await ready();
  await updateOrder(id, order({ product: "Silla", deliveredAt: "2027-03-01 10:00" }));
  await isVoid();
  await ready();
  await dismissRisk(id, "agent", "Adorno");
  await isVoid();
  await approve(id, "manager");
  const approval = (await listEvents(id)).findLast((event) => event.kind === "approved")!;
  assert.match(approval.detail, /150\.000.*Silla/);
});

test("a later message keeps a refund already done, so nobody refunds twice", async () => {
  for (const closeFirst of [false, true]) {
    const id = await make();
    await approve(id, "manager");
    await sendReply(id, "La devolución está aprobada.");
    await setActionDone(id, true);
    if (closeFirst) assert.deepEqual(await closeCase(id), { ok: true });
    await follow(id);
    await saveFacts(id, facts());
    assert.equal((await read(id)).actionDone, true);
    assert.equal((await read(id)).refundDecision.status, "approved");
    assert.deepEqual(await closeCase(id), { ok: false, missing: ["Avisarle al cliente la decisión"] });
    await sendReply(id, "De nada");
    assert.deepEqual(await closeCase(id), { ok: true });
  }
});

test("a reopened case without a refund starts its marks over", async () => {
  const id = await make({}, { type: "praise_or_question" });
  await sendReply(id, "Hola");
  await setActionDone(id, true);
  assert.deepEqual(await closeCase(id), { ok: true });
  await follow(id);
  assert.equal((await read(id)).status, "open");
  assert.equal((await read(id)).actionDone, false);
});

test("6: approving or replying from an old screen is refused, a fresh one works after the draft arrives", async () => {
  const id = await make();
  const old = (await read(id)).revision;
  await updateOrder(id, order({ price: 390000 }));
  await assert.rejects(approve(id, "manager", old), STALE);
  await assert.rejects(sendReply(id, "Aprobada", "agent", { revision: old }), STALE);
  const seen = (await read(id)).revision;
  await saveDraft(id, "Borrador", null, seen);
  await approve(id, "manager", seen);
  await sendReply(id, "Aprobada", "agent", { revision: (await read(id)).revision });
});

test("6: a draft written for an older revision is not saved", async () => {
  const id = await make();
  const old = (await read(id)).revision;
  await updateOrder(id, order({ price: 1 }));
  await saveDraft(id, "Viejo", null, old);
  assert.equal((await read(id)).draft, null);
});

test("7: an extraction does not overwrite a human classification", async () => {
  const id = await make({}, null);
  setAi({
    extractFacts: async () => {
      await setType(id, "double_charge", "agent", false);
      return facts({ type: "praise_or_question" });
    },
  });
  await analyze(id);
  assert.equal((await read(id)).facts?.type, "double_charge");
});

test("7: a reply sent while reading does not leave the analysis pending", async () => {
  const id = await make({}, null);
  let calls = 0;
  setAi({
    extractFacts: async () => {
      if (++calls === 1) await sendReply(id, "Lo vemos");
      return facts();
    },
  });
  await analyze(id);
  assert.equal((await read(id)).analysis, "done");
});

test("8: either extraction raises a dismissed case, and the full one is told what was reviewed", async () => {
  const id = await make({}, { type: "failure", physicalRisk: true });
  await dismissRisk(id, "agent", "Es decorativa");
  await follow(id, "Ahora se cortó la otra también");
  const reviewed: string[][] = [];
  setAi({
    extractFacts: async ({ messages, riskReviews }) => {
      if (messages.length > 1) reviewed.push(Object.values(riskReviews ?? {}));
      return facts({ type: "failure", physicalRisk: messages.length > 1 });
    },
  });
  await analyze(id);
  assert.deepEqual(reviewed, [["Es decorativa"]]);
  assert.equal((await read(id)).verdict.priority, "risk");
  assert.doesNotMatch(JSON.stringify(customerView(await read(id))), /decorativa/);
});

test("9: a dismissal from before a merge is refused", async () => {
  const older = await make({}, { type: "failure", physicalRisk: true });
  const newer = await make({}, { type: "failure", physicalRisk: true });
  const seen = (await read(newer)).revision;
  await mergeCases(newer, older);
  await saveFacts(older, facts({ type: "failure", physicalRisk: true }));
  await assert.rejects(dismissRisk(newer, "agent", "Adorno", seen), STALE);
});

test("10: after a failed analysis the risk question is required and risk can be raised by hand", async () => {
  const id = await make({}, null);
  await saveFacts(id, null);
  await assert.rejects(setType(id, "failure"), /riesgo/i);
  assert.equal((await read(id)).verdict.priority, "due_today");
  await setType(id, "failure", "agent", true);
  assert.equal(customerView(await read(id)).safety, true);
  const other = await make({}, { type: "failure" }, "Bea");
  await assert.rejects(raiseRisk(other, "agent", " "), /motivo/i);
  await raiseRisk(other, "agent", "La correa se cortó");
  assert.equal((await read(other)).verdict.priority, "risk");
  assert.equal((await listEvents(other)).at(-1)?.kind, "risk_raised");
});

test("10: raising a risk without facts keeps the case unclassified for closing", async () => {
  const id = await make({}, null);
  await saveFacts(id, null);
  await raiseRisk(id, "agent", "Correa cortada");
  await sendReply(id, "ok");
  assert.match((await missingOf(id)).join(), /Clasificar/);
});

test("11: merge rechecks the products inside the transaction", async () => {
  const older = await make({ product: "Silla" });
  const newer = await make({ product: "Silla" });
  await updateOrder(newer, order({ product: "Cochecito" }));
  await assert.rejects(mergeCases(newer, older), /producto/i);
});

test("12: a generic mark does not count as a refund and needs a new reply", async () => {
  const id = await make({ price: 90000 }, { type: "praise_or_question" });
  await answeredAndDone(id);
  await setType(id, "return");
  assert.deepEqual(await missingOf(id), ["Responder el último mensaje", "Marcar la devolución como hecha"]);
});

test("13: emptying the inbox removes its uploads and only those are served while referenced", async () => {
  await mkdir("data/uploads", { recursive: true });
  const orphan = "test-orphan-fix13.png";
  await writeFile(join("data/uploads", orphan), "x");
  const { caseId } = await submitMessage({
    customer: "Ana",
    text: "Foto",
    order: order(),
    photo: { bytes: new Uint8Array([1]), mediaType: "image/png" },
  });
  const name = (await read(caseId)).messages[0].photo!;
  const serve = async (photo: string) =>
    (await GET(new Request("http://x"), { params: Promise.resolve({ name: photo }) })).status;
  try {
    assert.equal(await serve(name), 200);
    assert.equal(await serve(orphan), 404);
    assert.equal(await serve("R-04.jpg"), 200);
    await emptyInbox();
    assert.equal(existsSync(join("data/uploads", name)), false);
    assert.equal(existsSync(join("data/uploads", orphan)), true);
    assert.equal(existsSync("data/fotos/R-04.jpg"), true);
  } finally {
    await rm(join("data/uploads", orphan), { force: true });
  }
});

test("14: a reply naming a third party needs an explicit, recorded confirmation", async () => {
  const id = await make({}, { thirdPartyNames: ["Marta Gómez"] });
  await assert.rejects(sendReply(id, "Era para Marta Gómez."), /otra persona/);
  assert.equal((await read(id)).messages.length, 1);
  await sendReply(id, "Era para Marta Gómez.", "agent", { namesConfirmed: true });
  assert.equal((await listEvents(id)).at(-1)?.kind, "name_confirmed");
});

test("15: a passed delivery is its own state for rules, explanation and closing", async () => {
  const cancel = facts({ type: "cancellation" });
  const at = (deliveredAt: string | null, now = NOW) => evaluate(cancel, order({ deliveredAt }), now);
  assert.equal(at("2027-03-10 16:00").shipment, "in_time");
  assert.equal(at("2027-03-10 16:00", "2027-03-10 12:00").shipment, "in_time");
  assert.equal(at("2027-03-10 16:00", "2027-03-10 12:01").shipment, "late");
  assert.equal(at(NOW).shipment, "delivered");
  assert.equal(at("2027-03-10 08:00").shipment, "delivered");
  assert.equal(at(null).shipment, "unknown");
  const passed = order({ deliveredAt: "2027-03-10 08:00" });
  const text = explainCase(cancel, passed, at(passed.deliveredAt), NOW).join(" ");
  assert.doesNotMatch(text, /estás a tiempo/);
  assert.match(text, /ya no se puede cancelar/);
  assert.match(at(passed.deliveredAt).action, /ya pasó/i);
  for (const deliveredAt of ["2027-03-10 08:00", null]) {
    const id = await make({ deliveredAt, price: 1000 }, { type: "cancellation" }, String(deliveredAt));
    await answeredAndDone(id);
    assert.deepEqual(await closeCase(id), { ok: true });
  }
});

test("16: a declared price needs approval until the team confirms it", async () => {
  const id = await make({ price: 90000, priceConfirmed: false });
  const current = await read(id);
  assert.equal(current.verdict.needsApproval, true);
  assert.match(current.verdict.approvalReason!, /sin confirmar/);
  const text = explainCase(current.facts, current.order, current.verdict, NOW).join(" ");
  assert.match(text, /verificar el precio/);
  assert.doesNotMatch(text, /no supera/);
  await confirmPrice(id, "agent", current.revision);
  assert.equal((await read(id)).verdict.needsApproval, false);
  assert.equal((await listEvents(id)).at(-1)?.kind, "price_confirmed");
  await answeredAndDone(id);
  assert.deepEqual(await closeCase(id), { ok: true });
});

test("a stuck analysis counts as failed after 90 seconds and can be run again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const id = await make({}, null);
  t.mock.timers.tick(60_000);
  assert.equal((await read(id)).analysis, "pending");
  t.mock.timers.tick(31_000);
  assert.equal((await read(id)).analysis, "failed");
  await restartAnalysis(id);
  assert.equal((await read(id)).analysis, "pending");
  await analyze(id);
  assert.equal((await read(id)).analysis, "done");
});

test("an existing database gets web prices unconfirmed and example prices confirmed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "claims-"));
  const path = join(dir, "old.db");
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE cases (id TEXT PRIMARY KEY, ref TEXT NOT NULL, customer TEXT NOT NULL, customer_key TEXT NOT NULL,
      product TEXT, product_key TEXT, price INTEGER, delivered_at TEXT, analysis TEXT NOT NULL DEFAULT 'pending',
      facts TEXT, draft TEXT, draft_warning TEXT, action_done INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open');
    INSERT INTO cases (id, ref, customer, customer_key, price) VALUES ('w', 'N-01', 'Ana', 'ana', 5), ('e', 'R-01', 'Bea', 'bea', 5);
  `);
  old.close();
  const shared = globalThis as Record<string, unknown>;
  const memory = shared.claimsStore;
  shared.claimsStore = undefined;
  process.env.DB_PATH = path;
  try {
    assert.equal((await read("w")).order.priceConfirmed, false);
    assert.equal((await read("e")).order.priceConfirmed, true);
    assert.equal((await read("w")).analysis, "failed");
    assert.equal((await read("w")).revision, 0);
  } finally {
    process.env.DB_PATH = ":memory:";
    shared.claimsStore = memory;
    rmSync(dir, { recursive: true });
  }
});

test("merging never confirms a declared price with a flag from a case without price", async () => {
  const older = await make({ price: 90000, priceConfirmed: false });
  const newer = await make({ price: 90000 });
  await updateOrder(newer, order({ price: null }));
  await mergeCases(newer, older);
  assert.equal((await read(older)).order.priceConfirmed, false);
});
