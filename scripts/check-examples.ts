import { SUITES, runBenchmark } from "../lib/benchmark.ts";

process.loadEnvFile();

const { cases, scores, seconds } = await runBenchmark();
for (const suite of SUITES) {
  const own = cases.filter((result) => result.suite === suite);
  console.log(suite);
  console.table(
    own.map((result) => ({
      caso: result.ids.join(" y "),
      tipo: result.actual?.type ?? "falló",
      prioridad: result.verdict.priority,
      aprobacion: result.verdict.needsApproval,
      faltan: result.actual?.missingInfo.join(" ") ?? "",
      cobertura: result.verdict.coverage.status,
      temas: result.actual?.policyTopics.join(" ") ?? "",
      posicion: result.position ? `${result.position}/${result.expectedPosition}` : "",
      ok: result.pass,
      segundos: Number(result.seconds.toFixed(1)),
    })),
  );
  for (const result of own.filter((c) => !c.pass)) console.log(result.ids[0], "esperado", result.expected, result.facts);
  console.log(`Puntaje ${suite}: ${scores[suite].passed}/${scores[suite].total}`);
}
const facts = (id: string) => cases.find((c) => c.ids.includes(id))?.facts;
console.log("R-10 purchaseDate:", facts("R-10")?.purchaseDate);
console.log("R-08 thirdPartyNames:", facts("R-08")?.thirdPartyNames);
console.log("R-04 customerDeadline:", facts("R-04")?.customerDeadline);
console.log(`Duración: ${seconds.toFixed(1)} s`);
if (SUITES.some((suite) => scores[suite].passed < scores[suite].total)) process.exitCode = 1;
