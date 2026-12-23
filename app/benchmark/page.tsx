import type { Metadata } from "next";
import { connection } from "next/server";
import { SUITES } from "../../lib/benchmark.ts";
import type { Benchmark, BenchmarkCase, Field, Outcome, Suite } from "../../lib/benchmark.ts";
import { MISSING_INFO_LABELS, PRIORITY_LABELS, TYPE_LABELS } from "../../lib/domain.ts";
import type { Coverage, PolicyTopic } from "../../lib/domain.ts";
import { formatDate, photoUrl } from "../format.ts";
import styles from "./benchmark.module.css";
import { RunButton } from "./run-button.tsx";
import { store } from "./store.ts";

export const metadata: Metadata = { title: "Benchmark - Reclamos Carestino" };

const SUITE_LABELS: Record<Suite, string> = { examples: "Ejemplos", rules: "Casos de reglas" };

const FIELD_LABELS: Record<Field, string> = {
  type: "Tipo",
  priority: "Prioridad",
  needsApproval: "Aprobación",
  missingInfo: "Datos faltantes",
  coverage: "Cobertura",
  policyTopics: "Reglas preguntadas",
};

const COVERAGE_LABELS: Record<Coverage["status"], string> = {
  covered: "Cubierto",
  expired: "Vencido",
  not_applicable: "No aplica",
  to_confirm: "A confirmar",
};

const TOPIC_LABELS: Record<PolicyTopic, string> = {
  shipping_cutoff: "Corte de envíos",
  replacement: "Reposición",
  warranty: "Garantía",
  refund_approval: "Aprobación de devoluciones",
};

const list = (items: string[]) => items.join(", ") || "Ninguno";

const FORMATS: { [K in Field]-?: (value: NonNullable<Outcome[K]>) => string } = {
  type: (value) => TYPE_LABELS[value],
  priority: (value) => PRIORITY_LABELS[value],
  needsApproval: (value) => (value ? "Sí" : "No"),
  missingInfo: (value) => list(value.map((item) => MISSING_INFO_LABELS[item])),
  coverage: (value) => COVERAGE_LABELS[value],
  policyTopics: (value) => list(value.map((item) => TOPIC_LABELS[item])),
};

function show<K extends Field>(field: K, outcome: Outcome | null): string {
  const value = outcome?.[field];
  return value === undefined ? "Sin respuesta" : (FORMATS[field] as (input: unknown) => string)(value);
}

function Row({ label, expected, actual, ok }: { label: string; expected: string; actual: string; ok: boolean }) {
  return (
    <tr className={ok ? undefined : styles.mismatch}>
      <th scope="row">
        {label}
        <span className={styles.mark}>{ok ? "Igual" : "Distinto"}</span>
      </th>
      <td>{expected}</td>
      <td>{actual}</td>
    </tr>
  );
}

function CaseCard({ result }: { result: BenchmarkCase }) {
  const status = !result.actual ? "Falló la llamada" : result.pass ? "Coincide" : "No coincide";
  return (
    <li className={`${styles.card} ${result.pass ? "" : styles.failed}`}>
      <div className={styles.head}>
        <h3>
          {result.ids.join(" y ")} · {result.customer}
        </h3>
        <span className={`badge ${result.pass ? styles.pass : styles.fail}`}>{status}</span>
      </div>
      {result.messages.map((message) => (
        <div key={message.id} className={styles.message}>
          <p>{message.text}</p>
          {message.photo && (
            <a href={photoUrl(message.photo)} target="_blank" rel="noreferrer">
              <img src={photoUrl(message.photo)} alt={`Foto del caso ${message.id} (se abre en otra pestaña)`} />
            </a>
          )}
        </div>
      ))}
      <p className={styles.meta}>
        {result.suite === "rules" && `Hora del caso: ${formatDate(result.now)}. `}
        Tardó {result.seconds.toFixed(1)} s.
      </p>
      <table className={styles.table}>
        <caption className="visually-hidden">Esperado y obtenido del caso {result.ids.join(" y ")}</caption>
        <thead>
          <tr>
            <th scope="col">Campo</th>
            <th scope="col">Esperado</th>
            <th scope="col">Obtenido</th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(result.matches) as Field[]).map((field) => (
            <Row
              key={field}
              label={FIELD_LABELS[field]}
              expected={show(field, result.expected)}
              actual={show(field, result.actual)}
              ok={result.matches[field] === true}
            />
          ))}
          {result.position !== null && (
            <Row
              label="Posición"
              expected={String(result.expectedPosition)}
              actual={String(result.position)}
              ok={result.position === result.expectedPosition}
            />
          )}
        </tbody>
      </table>
    </li>
  );
}

function Results({ result }: { result: Benchmark }) {
  return (
    <>
      <ul className={styles.scores}>
        {SUITES.map((suite) => (
          <li key={suite}>
            <a href={`#${suite}`}>{SUITE_LABELS[suite]}</a>
            <strong>
              {result.scores[suite].passed}/{result.scores[suite].total}
            </strong>
          </li>
        ))}
        <li>
          <span>Duración</span>
          <strong>{result.seconds.toFixed(1)} s</strong>
        </li>
      </ul>
      {SUITES.map((suite) => (
        <section key={suite} id={suite}>
          <h2>{SUITE_LABELS[suite]}</h2>
          {suite === "examples" && (
            <p className="muted">La posición en la bandeja se compara aparte y no cambia el puntaje.</p>
          )}
          <ul className={styles.cases}>
            {result.cases
              .filter((entry) => entry.suite === suite)
              .map((entry) => (
                <CaseCard key={entry.ids[0]} result={entry} />
              ))}
          </ul>
        </section>
      ))}
    </>
  );
}

export default async function BenchmarkPage() {
  await connection();
  return (
    <>
      <h1>Benchmark</h1>
      <p className="muted">
        Corre el flujo real sobre casos conocidos sin tocar la bandeja. El prompt se ajustó mirando estos casos, así que
        el puntaje detecta regresiones y no mide aciertos sobre mensajes nuevos.
      </p>
      <RunButton again={store.result !== null} />
      {store.result ? <Results result={store.result} /> : <p>Todavía no se corrió desde que se inició la app.</p>}
    </>
  );
}
