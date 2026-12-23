import { runBenchmark } from "../lib/benchmark.ts";

process.loadEnvFile();

const { cases, passed, total } = await runBenchmark();
console.table(
  cases.map((result) => ({
    caso: result.ids.join(" y "),
    tipo: result.actual?.type ?? "falló",
    prioridad: result.verdict.priority,
    aprobacion: result.verdict.needsApproval,
    faltan: result.actual?.missingInfo.join(" ") ?? "",
    posicion: `${result.position}/${result.expected.order}`,
    ok: result.pass,
    segundos: Number(result.seconds.toFixed(1)),
  })),
);
for (const result of cases.filter((c) => !c.pass)) console.log(result.ids[0], "esperado", result.expected);
const facts = (id: string) => cases.find((c) => c.ids.includes(id))?.facts;
console.log("R-10 purchaseDate:", facts("R-10")?.purchaseDate);
console.log("R-08 thirdPartyNames:", facts("R-08")?.thirdPartyNames);
console.log("R-04 customerDeadline:", facts("R-04")?.customerDeadline);
console.log(`Puntaje: ${passed}/${total}`);
if (passed < total) process.exitCode = 1;
