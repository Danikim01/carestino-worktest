import { runBenchmark } from "../../lib/benchmark.ts";
import type { Benchmark } from "../../lib/benchmark.ts";

const shared = globalThis as typeof globalThis & {
  benchmark?: { result: Benchmark | null; running: Promise<void> | null };
};

export const store = (shared.benchmark ??= { result: null, running: null });

export function refreshBenchmark(): Promise<void> {
  return (store.running ??= runBenchmark()
    .then((result) => void (store.result = result))
    .finally(() => (store.running = null)));
}
