import { readFile } from "node:fs/promises";
import type { Message } from "./db.ts";
import { NOW } from "./domain.ts";
import type { Coverage, Facts, Order, PolicyTopic, Priority, Verdict } from "./domain.ts";
import { readExamples } from "./examples.ts";
import { extractFromMessages, mapParallel } from "./pipeline.ts";
import { compareCases, evaluate } from "./rules.ts";

const GOLDEN_PATH = "data/golden.json";
const RULES_PATH = "data/golden-rules.json";

export const SUITES = ["examples", "rules"] as const;
export type Suite = (typeof SUITES)[number];

export type Outcome = {
  type: Facts["type"];
  priority: Priority;
  needsApproval: boolean;
  missingInfo: Facts["missingInfo"];
  coverage?: Coverage["status"];
  policyTopics?: PolicyTopic[];
};

export type Field = keyof Outcome;

type ExampleGolden = Outcome & { order: number; ids: string[] };

type RuleGolden = Order & { id: string; now: string; sentAt: string; customer: string; text: string; expected: Outcome };

type Input = {
  suite: Suite;
  ids: string[];
  expected: Outcome;
  expectedPosition: number | null;
  customer: string;
  order: Order;
  messages: Message[];
  now: string;
};

export type BenchmarkCase = Omit<Input, "order"> & {
  actual: Required<Outcome> | null;
  matches: Partial<Record<Field, boolean>>;
  pass: boolean;
  position: number | null;
  facts: Facts | null;
  verdict: Verdict;
  seconds: number;
};

export type Score = { passed: number; total: number };

export type Benchmark = { cases: BenchmarkCase[]; scores: Record<Suite, Score>; seconds: number };

const sameItems = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();

async function readGolden<T>(path: string): Promise<T[]> {
  return JSON.parse(await readFile(path, "utf8"));
}

async function readInputs(): Promise<Input[]> {
  const examples = await readExamples();
  const fromExamples = (await readGolden<ExampleGolden>(GOLDEN_PATH)).map(({ order, ids, ...expected }): Input => {
    const rows = examples.filter((example) => ids.includes(example.id));
    const [first] = rows;
    return {
      suite: "examples",
      ids,
      expected,
      expectedPosition: order,
      customer: first.customer,
      order: { product: first.product, price: first.price, deliveredAt: first.deliveredAt },
      messages: rows.map(({ id, text, photo, sentAt }) => ({ id, author: "customer", text, photo, sentAt })),
      now: NOW,
    };
  });
  const fromRules = (await readGolden<RuleGolden>(RULES_PATH)).map((rule): Input => ({
    suite: "rules",
    ids: [rule.id],
    expected: rule.expected,
    expectedPosition: null,
    customer: rule.customer,
    order: { product: rule.product, price: rule.price, deliveredAt: rule.deliveredAt },
    messages: [{ id: rule.id, author: "customer", text: rule.text, photo: null, sentAt: rule.sentAt }],
    now: rule.now,
  }));
  return [...fromExamples, ...fromRules];
}

function compare(expected: Outcome, actual: Required<Outcome> | null): Partial<Record<Field, boolean>> {
  return Object.fromEntries(
    (Object.keys(expected) as Field[]).map((field) => {
      const wanted = expected[field];
      const got = actual?.[field];
      const same = Array.isArray(wanted) ? Array.isArray(got) && sameItems(wanted, got) : wanted === got;
      return [field, same];
    }),
  );
}

async function runCase({ order, ...input }: Input) {
  const started = performance.now();
  let facts: Facts | null = null;
  try {
    facts = await extractFromMessages(input.messages, order);
  } catch (error) {
    console.error("benchmark failed:", error instanceof Error ? error.constructor.name : typeof error);
  }
  const seconds = (performance.now() - started) / 1000;
  const verdict = evaluate(facts, order, input.now);
  const actual = facts && {
    type: facts.type,
    priority: verdict.priority,
    needsApproval: verdict.needsApproval,
    missingInfo: facts.missingInfo,
    coverage: verdict.coverage.status,
    policyTopics: facts.policyTopics,
  };
  const matches = compare(input.expected, actual);
  const result: BenchmarkCase = {
    ...input,
    actual,
    matches,
    pass: Object.values(matches).every(Boolean),
    position: null,
    facts,
    verdict,
    seconds,
  };
  return result;
}

export async function runBenchmark(): Promise<Benchmark> {
  const started = performance.now();
  const cases = await mapParallel(await readInputs(), runCase);

  cases
    .filter((result) => result.suite === "examples")
    .map((result) => ({
      result,
      verdict: result.verdict,
      type: result.facts?.type ?? null,
      firstReceivedAt: result.messages[0].sentAt,
    }))
    .sort(compareCases)
    .forEach(({ result }, index) => (result.position = index + 1));

  const score = (suite: Suite): Score => {
    const own = cases.filter((result) => result.suite === suite);
    return { passed: own.filter((result) => result.pass).length, total: own.length };
  };
  return {
    cases,
    scores: { examples: score("examples"), rules: score("rules") },
    seconds: (performance.now() - started) / 1000,
  };
}
