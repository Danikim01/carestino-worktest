import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { NOW, factsSchema } from "./domain.ts";
import type { Facts, Order } from "./domain.ts";
import { compareCases, evaluate } from "./rules.ts";

const facts = (over: Partial<Facts> = {}): Facts => ({
  type: "unclear",
  physicalRisk: false,
  missingInfo: [],
  customerDeadline: null,
  purchaseDate: null,
  photoFindings: null,
  thirdPartyNames: [],
  batch: null,
  summary: "Resumen",
  ...over,
});

const order = (over: Partial<Order> = {}): Order => ({
  product: "Cochecito",
  price: 150000,
  deliveredAt: "2027-03-05 15:00",
  ...over,
});

const example = (
  id: string,
  firstReceivedAt: string,
  price: number,
  deliveredAt: string | null,
  over: Partial<Facts>,
) => {
  const extracted = facts(over);
  return {
    id,
    firstReceivedAt,
    type: extracted.type,
    verdict: evaluate(extracted, { product: "x", price, deliveredAt }, NOW),
  };
};

const examples = [
  example("R-01", "2027-03-09 17:40", 310000, "2027-03-09 15:10", { type: "damaged_packaging" }),
  example("R-02", "2027-03-09 18:05", 190000, "2027-03-10 17:00", { type: "address_change", missingInfo: ["new_address"] }),
  example("R-03", "2027-03-09 19:12", 175000, "2027-03-08 15:20", { type: "double_charge" }),
  example("R-04", "2027-03-09 20:30", 260000, "2027-02-22 16:00", { type: "failure", physicalRisk: true, customerDeadline: "2027-03-10 12:00" }),
  example("R-05", "2027-03-09 21:15", 150000, "2027-03-04 14:45", { type: "unclear", missingInfo: ["clear_photo", "problem_description"] }),
  example("R-06", "2027-03-09 22:02", 310000, "2027-03-02 14:40", { type: "return" }),
  example("R-08", "2027-03-10 07:15", 190000, "2027-03-09 16:30", { type: "wrong_damaged_or_missing" }),
  example("R-09", "2027-03-10 07:48", 150000, "2027-03-10 16:00", { type: "cancellation" }),
  example("R-10", "2027-03-10 08:05", 268000, null, { type: "failure", purchaseDate: "2025-11-14" }),
  example("R-11", "2027-03-10 08:20", 85000, "2027-03-05 15:10", { type: "praise_or_question" }),
  example("R-12", "2027-03-10 08:41", 190000, "2027-03-08 16:20", { type: "failure", physicalRisk: true, batch: "L-27" }),
];

test("example cases match priority, approval and inbox order", () => {
  const table = examples
    .toSorted(compareCases)
    .map((c) => [c.id, c.verdict.priority, c.verdict.needsApproval]);
  assert.deepEqual(table, [
    ["R-04", "risk", false],
    ["R-12", "risk", false],
    ["R-02", "due_today", false],
    ["R-09", "due_today", true],
    ["R-05", "normal", false],
    ["R-01", "normal", false],
    ["R-03", "normal", true],
    ["R-06", "normal", true],
    ["R-08", "normal", false],
    ["R-10", "normal", false],
    ["R-11", "low", false],
  ]);
});

test("R-10 warranty expired on 2026-11-14", () => {
  const { verdict } = examples.find((c) => c.id === "R-10")!;
  assert.equal(verdict.coverage.status, "expired");
  assert.equal(verdict.coverage.until, "2026-11-14");
  assert.equal(verdict.coverage.estimated, false);
  assert.match(verdict.action, /14\/11\/2026/);
});

test("refund approval limit", () => {
  const run = (price: number | null) => evaluate(facts({ type: "return" }), order({ price }), NOW);
  assert.equal(run(100000).needsApproval, false);
  assert.equal(run(100000).approvalReason, null);
  assert.equal(run(100001).needsApproval, true);
  assert.equal(run(null).needsApproval, true);
  assert.ok(run(null).approvalReason);
  assert.equal(run(100000).isRefund, true);
  assert.doesNotMatch(run(100000).action, /reembols|devolver la plata/i);
  assert.equal(evaluate(facts({ type: "failure" }), order({ price: null }), NOW).needsApproval, false);
});

test("12:00 cutoff is inclusive", () => {
  const run = (now: string) =>
    evaluate(facts({ type: "cancellation" }), order({ deliveredAt: "2027-03-10 16:00" }), now);
  for (const now of ["2027-03-10 11:59", "2027-03-10 12:00"]) {
    assert.equal(run(now).priority, "due_today");
    assert.equal(run(now).dueAt, "2027-03-10 12:00");
    assert.match(run(now).action, /Frenar el envío ahora.*después/);
  }
  const late = run("2027-03-10 12:01");
  assert.equal(late.priority, "normal");
  assert.equal(late.dueAt, null);
  assert.match(late.action, /no prometer/i);
  assert.equal(run("2027-03-10 11:59").replyBy, "hoy antes de las 12");
  assert.equal(run("2027-03-10 12:00").replyBy, "hoy");
});

test("address change for tomorrow is normal, without delivery date is due today", () => {
  const change = facts({ type: "address_change" });
  const tomorrow = evaluate(change, order({ deliveredAt: "2027-03-11 16:00" }), NOW);
  assert.equal(tomorrow.priority, "normal");
  assert.equal(tomorrow.dueAt, "2027-03-11 12:00");
  assert.equal(tomorrow.replyBy, "hoy");
  const unknown = evaluate(change, order({ deliveredAt: null }), NOW);
  assert.equal(unknown.priority, "due_today");
  assert.equal(unknown.dueAt, null);
});

test("10 day coverage is inclusive", () => {
  const run = (now: string) =>
    evaluate(facts({ type: "wrong_damaged_or_missing" }), order({ deliveredAt: "2027-03-01 16:00" }), now).coverage;
  assert.equal(run("2027-03-11 23:59").status, "covered");
  assert.equal(run("2027-03-12 00:00").status, "expired");
  assert.equal(run(NOW).until, "2027-03-11");
});

test("warranty last day is covered, next day is not", () => {
  const run = (now: string) =>
    evaluate(facts({ type: "failure", purchaseDate: "2026-03-10" }), order(), now).coverage.status;
  assert.equal(run("2027-03-10 23:59"), "covered");
  assert.equal(run("2027-03-11 00:00"), "expired");
});

test("warranty without purchase date is estimated, without any date is to confirm", () => {
  const failure = facts({ type: "failure" });
  const estimated = evaluate(failure, order(), NOW).coverage;
  assert.deepEqual([estimated.status, estimated.until, estimated.estimated], ["covered", "2028-03-05", true]);
  const unknown = evaluate(failure, order({ deliveredAt: null }), NOW).coverage;
  assert.deepEqual([unknown.status, unknown.until], ["to_confirm", null]);
  assert.equal(evaluate(facts({ type: "damaged_packaging" }), order(), NOW).coverage.status, "not_applicable");
});

test("null facts are due today for manual review", () => {
  const verdict = evaluate(null, order(), NOW);
  assert.equal(verdict.priority, "due_today");
  assert.equal(verdict.reason, "Revisar a mano");
  assert.equal(verdict.coverage.status, "to_confirm");
  assert.equal(verdict.needsApproval, false);
});

test("malformed dates are unknown", () => {
  for (const bad of ["mañana", "2027-02-30", "2027-13-01", "10/03/2027", ""]) {
    const coverage = evaluate(facts({ type: "failure", purchaseDate: bad }), order({ deliveredAt: null }), NOW).coverage;
    assert.equal(coverage.status, "to_confirm", bad);
    assert.equal(evaluate(facts({ type: "failure", purchaseDate: bad }), order(), NOW).coverage.estimated, true, bad);
    assert.equal(evaluate(facts({ physicalRisk: true, customerDeadline: bad }), order(), NOW).dueAt, null, bad);
    assert.equal(evaluate(facts({ type: "cancellation" }), order({ deliveredAt: bad }), NOW).priority, "due_today", bad);
  }
  assert.equal(evaluate(facts({ physicalRisk: true, customerDeadline: "2027-03-10 25:00" }), order(), NOW).dueAt, null);
});

test("facts schema requires every key and accepts nulls", () => {
  const schema = z.toJSONSchema(factsSchema) as { required: string[]; properties: object };
  assert.deepEqual(schema.required, Object.keys(schema.properties));
  assert.ok(factsSchema.safeParse(facts()).success);
  assert.equal(factsSchema.safeParse({ ...facts(), batch: undefined }).success, false);
});
