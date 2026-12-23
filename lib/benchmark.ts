import { readFile } from "node:fs/promises";
import type { Message } from "./db.ts";
import { NOW } from "./domain.ts";
import type { Facts, Order, Priority, Verdict } from "./domain.ts";
import { readExamples } from "./examples.ts";
import { extractFromMessages, mapParallel } from "./pipeline.ts";
import { compareCases, evaluate } from "./rules.ts";

const GOLDEN_PATH = "data/golden.json";

export type Expected = {
  order: number;
  ids: string[];
  type: Facts["type"];
  priority: Priority;
  needsApproval: boolean;
  missingInfo: Facts["missingInfo"];
};

export type BenchmarkCase = {
  ids: string[];
  expected: Expected;
  actual: Pick<Expected, "type" | "priority" | "needsApproval" | "missingInfo"> | null;
  matches: { type: boolean; priority: boolean; needsApproval: boolean; missingInfo: boolean };
  pass: boolean;
  position: number;
  facts: Facts | null;
  verdict: Verdict;
  seconds: number;
};

export type Benchmark = { cases: BenchmarkCase[]; passed: number; total: number };

const sameItems = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();

export async function runBenchmark(): Promise<Benchmark> {
  const golden: Expected[] = JSON.parse(await readFile(GOLDEN_PATH, "utf8"));
  const examples = await readExamples();

  const results = await mapParallel(golden, async (expected) => {
    const rows = examples.filter((example) => expected.ids.includes(example.id));
    const messages: Message[] = rows.map((row) => ({
      id: row.id,
      author: "customer",
      text: row.text,
      photo: row.photo,
      sentAt: row.sentAt,
    }));
    const order: Order = {
      product: rows[0].product,
      price: rows[0].price,
      deliveredAt: rows[0].deliveredAt,
    };
    const started = performance.now();
    let facts: Facts | null = null;
    try {
      facts = await extractFromMessages(messages, order);
    } catch (error) {
      console.error("benchmark failed:", error instanceof Error ? error.constructor.name : typeof error);
    }
    const seconds = (performance.now() - started) / 1000;
    const verdict = evaluate(facts, order, NOW);
    const actual = facts && {
      type: facts.type,
      priority: verdict.priority,
      needsApproval: verdict.needsApproval,
      missingInfo: facts.missingInfo,
    };
    const matches = {
      type: actual?.type === expected.type,
      priority: actual?.priority === expected.priority,
      needsApproval: actual?.needsApproval === expected.needsApproval,
      missingInfo: actual !== null && sameItems(actual.missingInfo, expected.missingInfo),
    };
    return {
      ids: expected.ids,
      expected,
      actual,
      matches,
      pass: Object.values(matches).every(Boolean),
      position: 0,
      facts,
      verdict,
      seconds,
      type: facts?.type ?? null,
      firstReceivedAt: rows[0].sentAt,
    };
  });

  [...results].sort(compareCases).forEach((result, index) => (result.position = index + 1));
  const cases = results.map(({ type, firstReceivedAt, ...result }) => result);
  return { cases, passed: cases.filter((c) => c.pass).length, total: cases.length };
}
