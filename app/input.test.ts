import assert from "node:assert/strict";
import { test } from "node:test";
import type { Case } from "../lib/db.ts";
import { customerView } from "./customer-view.ts";
import { formatDate, photoUrl } from "./format.ts";
import { MAX_PHOTO_BYTES, PHOTO_NAME, parseMessage, parseOrder, readPhoto } from "./input.ts";

const form = (values: Record<string, string | Blob>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

test("parseMessage rejects an empty message and a missing name", () => {
  assert.equal(parseMessage(form({ customer: "Ana", text: "   " })).success, false);
  assert.equal(parseMessage(form({ customer: "", text: "Hola" })).success, false);
  assert.equal(parseMessage(form({ customer: "Ana", text: "a".repeat(2001) })).success, false);
});

test("parseOrder normalizes the date and price", () => {
  const parsed = parseOrder(form({ product: " Cochecito ", price: "150000", deliveredAt: "2027-03-10T16:00" }));
  assert.deepEqual(parsed.data, { product: "Cochecito", price: 150000, deliveredAt: "2027-03-10 16:00" });
  assert.deepEqual(parseOrder(form({})).data, { product: null, price: null, deliveredAt: null });
});

test("parseOrder rejects negative or non numeric prices and impossible dates", () => {
  for (const price of ["-1", "abc", "1e9", "Infinity"]) assert.equal(parseOrder(form({ price })).success, false, price);
  for (const deliveredAt of ["2027-02-30T10:00", "mañana", "2027-03-10T25:00"])
    assert.equal(parseOrder(form({ deliveredAt })).success, false, deliveredAt);
});

test("readPhoto trusts the bytes, not the declared type", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
  const ok = await readPhoto(new File([png], "a.txt", { type: "text/plain" }));
  assert.ok(ok.success && ok.photo?.mediaType === "image/png");
  assert.equal((await readPhoto(new File(["<svg/>"], "a.png", { type: "image/png" }))).success, false);
  const big = new Uint8Array(MAX_PHOTO_BYTES + 1);
  big.set(png);
  assert.equal((await readPhoto(new File([big], "a.png"))).success, false);
  assert.deepEqual(await readPhoto(new File([], "")), { success: true, photo: null });
  assert.deepEqual(await readPhoto(null), { success: true, photo: null });
});

test("PHOTO_NAME only allows plain image names", () => {
  for (const name of ["R-04.jpg", "3f1c2b9a-aaaa.webp", "a_b.png"]) assert.match(name, PHOTO_NAME);
  for (const name of ["../app.db", "..%2Fapp.db", "a/b.png", ".png", "a.svg", "a.png\n", "..\\a.png", "app.db"])
    assert.doesNotMatch(name, PHOTO_NAME);
});

test("dates and photo urls", () => {
  assert.equal(formatDate("2027-03-10 12:00"), "10/03 12:00");
  assert.equal(photoUrl("fotos/R-04.jpg"), "/fotos/R-04.jpg");
});

const claim = (over: Partial<Case> = {}): Case => ({
  id: "id",
  ref: "REF-SECRET",
  revision: 0,
  riskReviews: { m1: "REVIEW-SECRET" },
  customer: "Ana Pérez",
  order: { product: "Cochecito", price: 987654, deliveredAt: null },
  messages: [{ id: "m1", author: "customer", text: "Hola", photo: null, sentAt: "2027-03-10 09:00" }],
  analysis: "done",
  facts: {
    type: "address_change",
    physicalRisk: false,
    missingInfo: ["new_address"],
    customerDeadline: null,
    purchaseDate: null,
    photoFindings: "FINDINGS-SECRET",
    thirdPartyNames: ["THIRD-SECRET"],
    batch: null,
    policyTopics: [],
    summary: "SUMMARY-SECRET",
  },
  verdict: {
    priority: "due_today",
    reason: "REASON-SECRET",
    dueAt: null,
    coverage: { status: "not_applicable", until: null, estimated: false, detail: "COVERAGE-SECRET" },
    action: "ACTION-SECRET",
    shipment: null,
    isRefund: false,
    needsApproval: true,
    approvalReason: "APPROVAL-SECRET",
    replyBy: "hoy antes de las 12",
  },
  draft: "DRAFT-SECRET",
  draftWarning: "WARNING-SECRET",
  actionDone: false,
  shipmentStopped: false,
  shipmentMarkRequired: false,
  refundDecision: { status: "pending", reason: null },
  replyOwed: true,
  unreviewed: null,
  duplicateOf: null,
  status: "open",
  ...over,
});

test("customerView never exposes internal data", () => {
  const json = JSON.stringify(customerView(claim()));
  assert.doesNotMatch(json, /SECRET|987654|due_today/);
  assert.match(json, /Cambio de dirección/);
  assert.match(json, /hoy antes de las 12/);
  assert.match(json, /dirección nueva/);
});

test("customerView says a person will read unclassified cases and flags risk", () => {
  const failed = customerView(claim({ facts: null, analysis: "failed" }));
  assert.match(failed.status.join(" "), /una persona/i);
  assert.equal(failed.safety, false);
  const risky = claim();
  risky.facts!.physicalRisk = true;
  assert.equal(customerView(risky).safety, true);
});

test("customerView places the status before later team replies", () => {
  const view = customerView(
    claim({
      messages: [
        ...claim().messages,
        { id: "m2", author: "team", text: "Listo", photo: null, sentAt: "2027-03-10 09:00" },
      ],
    }),
  );
  assert.deepEqual(view.messages.map((message) => message.id), ["m1"]);
  assert.deepEqual(view.replies.map((message) => message.id), ["m2"]);
  assert.doesNotMatch(view.status.join(" "), /Te respondemos|dirección nueva/);
});

test("customerView explains the rule that applies until the team replies", () => {
  assert.match(customerView(claim()).status.join(" "), /hasta las 12/);
  const reply = { id: "m2", author: "team" as const, text: "Listo", photo: null, sentAt: "2027-03-10 09:00" };
  const answered = customerView(claim({ messages: [...claim().messages, reply] }));
  assert.doesNotMatch(answered.status.join(" "), /hasta las 12 de ese día/);
  assert.doesNotMatch(customerView(claim({ analysis: "pending" })).status.join(" "), /de ese día/);
});
