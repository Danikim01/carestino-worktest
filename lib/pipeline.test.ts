import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { beforeEach, test } from "node:test";
import { runBenchmark } from "./benchmark.ts";
import {
  addCustomerMessage,
  approve,
  dismissRisk,
  getCase,
  listCases,
  mergeCases,
  reject,
  resetAll,
  saveFacts,
  sendReply,
} from "./db.ts";
import type { Facts, Order } from "./domain.ts";
import { parseCsv } from "./examples.ts";
import { analyze, draftForCase, loadExamples, resolvePhotoPath, setAi, submitMessage } from "./pipeline.ts";

process.env.DB_PATH = ":memory:";

const order: Order = { product: "Cochecito", price: 1000, priceConfirmed: true, deliveredAt: null };

const facts = (over: Partial<Facts> = {}): Facts => ({
  type: "failure",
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

const submit = (over: Partial<Parameters<typeof submitMessage>[0]> = {}) =>
  submitMessage({ customer: "Nora Quiroga", text: "Se rompió", order, photo: null, ...over });

const read = async (id: string) => (await getCase(id))!;

const fail = async (): Promise<never> => {
  throw new TypeError("boom");
};

beforeEach(async () => {
  await resetAll();
  setAi({ extractFacts: async () => facts(), draftReply: async () => "Hola Nora, lo revisamos." });
});

test("the message is saved before the AI runs and survives its failure", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  let saved = 0;
  setAi({
    extractFacts: async () => {
      saved = (await listCases())[0].messages.length;
      return fail();
    },
  });
  const { caseId } = await submit();
  const failed = await read(caseId);
  assert.equal(saved, 1);
  assert.equal(failed.analysis, "failed");
  assert.equal(failed.messages[0].text, "Se rompió");
  assert.equal(failed.verdict.reason, "Revisar a mano");
  assert.equal(JSON.stringify(logged.mock.calls.map((c) => c.arguments)).includes("boom"), false);
});

test("extraction receives every message and photo of the case", async () => {
  const seen: number[][] = [];
  setAi({
    extractFacts: async ({ messages, photos }) => {
      seen.push([messages.length, photos.length]);
      return facts();
    },
  });
  const bytes = new Uint8Array([1, 2, 3]);
  const { caseId } = await submit({ photo: { bytes, mediaType: "image/png" } });
  await submit({ caseId });
  const name = (await read(caseId)).messages[0].photo!;
  assert.deepEqual(seen, [[1, 1], [2, 1]]);
  assert.ok(existsSync(resolvePhotoPath(name)!));
  await rm(resolvePhotoPath(name)!);
});

test("resolvePhotoPath accepts only plain known file names", () => {
  assert.equal(resolvePhotoPath("R-04.jpg"), "data/fotos/R-04.jpg");
  for (const name of ["../mensajes.csv", "fotos/R-04.jpg", "..", "R-04.jpg\0", "nope.jpg", "mensajes.csv"]) {
    assert.equal(resolvePhotoPath(name), null);
  }
});

test("draftForCase saves the draft, and skips unclassified or answered cases", async () => {
  const { caseId } = await submit();
  await draftForCase(caseId);
  assert.equal((await read(caseId)).draft, "Hola Nora, lo revisamos.");

  let calls = 0;
  setAi({ draftReply: async () => String(++calls) });
  await sendReply(caseId, "Listo");
  await draftForCase(caseId);
  const unclassified = await addCustomerMessage({ customer: "Ana", text: "x", photo: null, order });
  await draftForCase(unclassified.id);
  assert.equal(calls, 0);
});

test("a draft naming a third party is discarded with a warning", async () => {
  setAi({ extractFacts: async () => facts({ thirdPartyNames: ["Marta Gómez"] }) });
  const { caseId } = await submit();
  for (const draft of ["Es el paquete de MARTA GOMEZ.", "La etiqueta dice gomez.", "Era para Marta."]) {
    setAi({ draftReply: async () => draft });
    await draftForCase(caseId);
    assert.equal((await read(caseId)).draft, null, draft);
    assert.match((await read(caseId)).draftWarning!, /otra persona/);
  }
});

test("a surname shared with the customer does not discard the draft", async () => {
  setAi({ extractFacts: async () => facts({ thirdPartyNames: ["Marta Quiroga"] }) });
  const { caseId } = await submit();
  await draftForCase(caseId);
  assert.equal((await read(caseId)).draft, "Hola Nora, lo revisamos.");
});

test("a failed draft is stored as a warning", async (t) => {
  t.mock.method(console, "error", () => {});
  const { caseId } = await submit();
  setAi({ draftReply: fail });
  await draftForCase(caseId);
  const current = await read(caseId);
  assert.equal(current.draft, null);
  assert.match(current.draftWarning!, /No se pudo/);
});

test("a stale draft is not saved", async () => {
  const { caseId } = await submit();
  setAi({
    draftReply: async () => {
      await addCustomerMessage({ caseId, customer: "Nora Quiroga", text: "Otra cosa", photo: null, order });
      return "Viejo";
    },
  });
  await draftForCase(caseId);
  assert.equal((await read(caseId)).draft, null);
  assert.equal((await read(caseId)).draftWarning, null);
});

test("a stale extraction does not overwrite a newer one", async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  setAi({
    extractFacts: async ({ messages }) => {
      if (messages.length === 1) await gate;
      return facts({ summary: String(messages.length) });
    },
  });
  const first = submit();
  while ((await listCases()).length === 0) await new Promise((resolve) => setImmediate(resolve));
  const [{ id }] = await listCases();
  await submit({ caseId: id });
  release();
  await first;
  assert.equal((await read(id)).facts?.summary, "2");
});

test("loadExamples loads once, groups Nora and works four cases at a time", async () => {
  let running = 0;
  let peak = 0;
  let calls = 0;
  setAi({
    extractFacts: async () => {
      calls++;
      peak = Math.max(peak, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return facts();
    },
  });
  await loadExamples();
  await loadExamples();
  const cases = await listCases();
  assert.equal(cases.length, 11);
  assert.equal(calls, 11);
  assert.equal(peak, 4);
  const nora = cases.find((c) => c.ref === "R-01")!;
  assert.deepEqual(nora.messages.map((m) => [m.id, m.sentAt]), [
    ["R-01", "2027-03-09 17:40"],
    ["R-07", "2027-03-09 22:40"],
  ]);
  assert.ok(cases.every((c) => c.draft));
  assert.equal(cases.find((c) => c.ref === "R-04")!.messages[0].photo, "R-04.jpg");
});

const riskOn =
  (word: string) =>
  async ({ messages, riskReviews = {} }: { messages: { id: string; text: string }[]; riskReviews?: object }) =>
    facts({ physicalRisk: messages.some((m) => !(m.id in riskReviews) && m.text.includes(word)) });

async function dismissedCase() {
  setAi({ extractFacts: riskOn("rota") });
  const { caseId } = await submit({ text: "La traba está rota" });
  await dismissRisk(caseId, "agent", "Es decorativa");
  return caseId;
}

test("an old dismissed message does not raise the risk again", async () => {
  const caseId = await dismissedCase();
  await submit({ caseId, text: "Gracias" });
  assert.equal((await read(caseId)).analysis, "done");
  assert.equal((await read(caseId)).facts?.physicalRisk, false);
});

test("a new message that shows risk marks a dismissed case again", async () => {
  const caseId = await dismissedCase();
  await submit({ caseId, text: "Ahora se soltó la rueda rota" });
  assert.equal((await read(caseId)).verdict.priority, "risk");
});

test("when the check of the new message fails, the full analysis decides", async (t) => {
  t.mock.method(console, "error", () => {});
  const caseId = await dismissedCase();
  setAi({
    extractFacts: async ({ messages }) => (messages.length === 1 ? fail() : facts({ physicalRisk: true })),
  });
  await submit({ caseId, text: "Otra cosa" });
  assert.equal((await read(caseId)).verdict.priority, "risk");
});

test("a new risk is kept even if the full analysis fails", async (t) => {
  t.mock.method(console, "error", () => {});
  const caseId = await dismissedCase();
  setAi({
    extractFacts: async ({ messages }) => (messages.length > 1 ? fail() : facts({ physicalRisk: true })),
  });
  await submit({ caseId, text: "Se soltó" });
  assert.equal((await read(caseId)).verdict.priority, "risk");
  assert.equal((await read(caseId)).analysis, "failed");
});

test("an analysis that finishes after a merge is not saved on the other case", async () => {
  const older = await submit({ text: "Primero" });
  const newer = await addCustomerMessage({ customer: "Nora Quiroga", text: "Segundo", photo: null, order });
  setAi({
    extractFacts: async () => {
      await mergeCases(newer.id, older.caseId, "agent");
      return facts({ type: "return" });
    },
  });
  await analyze(newer.id);
  assert.equal((await read(older.caseId)).analysis, "pending");
  assert.equal((await read(older.caseId)).facts?.type, "failure");
});

test("the draft is rewritten after a decision, even if the team had already replied", async () => {
  setAi({ extractFacts: async () => facts({ type: "return" }) });
  const { caseId } = await submit({ order: { ...order, price: 310000 } });
  await sendReply(caseId, "Lo revisamos");
  setAi({ draftReply: async ({ case: c }) => `Decisión: ${c.refundDecision.status}` });
  await reject(caseId, "manager", "Fuera de plazo");
  await draftForCase(caseId);
  assert.equal((await read(caseId)).draft, "Decisión: rejected");
  setAi({
    draftReply: async () => {
      await approve(caseId, "manager");
      return "Viejo";
    },
  });
  await draftForCase(caseId);
  assert.equal((await read(caseId)).draft, null);
});

test("a web message with another person's name and product gets its own case", async () => {
  const first = await submit();
  const second = await submit();
  assert.notEqual(first.caseId, second.caseId);
  assert.equal((await read(second.caseId)).messages.length, 1);
});

test("parseCsv handles quotes, commas and newlines inside quotes", () => {
  assert.deepEqual(parseCsv('a,b,c\r\n1,"x, ""y""\nz",\n'), [{ a: "1", b: 'x, "y"\nz', c: "" }]);
});

test("runBenchmark scores both suites, survives a failure and leaves the inbox alone", async (t) => {
  t.mock.method(console, "error", () => {});
  let running = 0;
  let peak = 0;
  setAi({
    extractFacts: async ({ messages }) => {
      peak = Math.max(peak, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      if (messages[0].id === "R-03") return fail();
      return facts({ type: "praise_or_question", policyTopics: messages[0].id === "C-11" ? ["warranty"] : [] });
    },
  });
  const result = await runBenchmark();
  const byId = (id: string) => result.cases.find((c) => c.ids[0] === id)!;

  assert.equal(peak, 4);
  assert.deepEqual(result.scores, { examples: { passed: 1, total: 11 }, rules: { passed: 1, total: 12 } });
  assert.equal(byId("R-11").pass, true);
  assert.equal(byId("C-11").pass, true);
  assert.equal(byId("C-11").suite, "rules");
  assert.equal(byId("C-10").matches.policyTopics, false);
  assert.equal(byId("C-10").pass, false);
  assert.equal("coverage" in byId("C-10").matches, false);
  assert.equal(byId("C-04").matches.coverage, false);
  assert.equal("policyTopics" in byId("R-11").matches, false);
  const failed = byId("R-03");
  assert.deepEqual([failed.pass, failed.actual, failed.suite], [false, null, "examples"]);
  assert.equal(new Set(result.cases.filter((c) => c.suite === "examples").map((c) => c.position)).size, 11);
  assert.equal(byId("C-01").position, null);
  assert.equal((await listCases()).length, 0);
});

test("rule cases are judged with their own clock", async () => {
  setAi({
    extractFacts: async ({ messages }) => facts({ type: messages[0].id === "C-02" ? "cancellation" : "failure", purchaseDate: "2026-03-10" }),
  });
  const { cases } = await runBenchmark();
  const late = cases.find((c) => c.ids[0] === "C-02")!;
  assert.equal(late.verdict.priority, "normal");
  assert.equal(late.matches.priority, true);
});
