import Link from "next/link";
import { connection } from "next/server";
import { listCases } from "../../lib/db.ts";
import type { Case } from "../../lib/db.ts";
import { MISSING_INFO_LABELS, PRIORITY_LABELS, TYPE_LABELS } from "../../lib/domain.ts";
import type { Priority } from "../../lib/domain.ts";
import { AutoRefresh } from "../auto-refresh.tsx";
import { STATUS_LABELS, formatDate } from "../format.ts";
import { InboxTools } from "./inbox-tools.tsx";
import { PriorityBadge } from "./priority-badge.tsx";

function CaseCard({ item, position }: { item: Case; position: number | null }) {
  const { verdict, facts, order, messages, status } = item;
  return (
    <li className={`case-card edge-${status === "resolved" ? "done" : verdict.priority}`}>
      <div className="case-head">
        {position !== null && <span className="position">{position}</span>}
        <PriorityBadge priority={verdict.priority} />
        {position === 1 && <span className="start-here">Empezá por acá</span>}
        <span className="case-status">{STATUS_LABELS[status]}</span>
      </div>
      <h2>
        <Link href={`/equipo/${item.id}`}>
          {item.ref} · {item.customer}
        </Link>
      </h2>
      <p className="case-meta">
        {order.product ?? "Producto sin indicar"} · {facts ? TYPE_LABELS[facts.type] : "Sin clasificar"}
      </p>
      <p className="case-reason">
        <strong>{verdict.reason}</strong>
        {verdict.dueAt && <span> · Vence {formatDate(verdict.dueAt)}</span>}
      </p>
      {item.duplicateOf && (
        <p className="warning">
          Posible repetido de <Link href={`/equipo/${item.duplicateOf.id}`}>{item.duplicateOf.ref}</Link>
        </p>
      )}
      {item.refundDecision.status === "rejected" && verdict.needsApproval && status !== "resolved" && (
        <p className="warning">Devolución rechazada: falta cerrar con el cliente.</p>
      )}
      {facts?.summary && <p>{facts.summary}</p>}
      <p className="case-meta">
        {messages.length} {messages.length === 1 ? "mensaje" : "mensajes"}
        {facts && facts.missingInfo.length > 0 && (
          <span> · Falta: {facts.missingInfo.map((key) => MISSING_INFO_LABELS[key].toLowerCase()).join(", ")}</span>
        )}
      </p>
    </li>
  );
}

export default async function InboxPage() {
  await connection();
  const cases = await listCases();
  const open = cases.filter((item) => item.status !== "resolved");
  const resolved = cases.filter((item) => item.status === "resolved");

  return (
    <>
      <h1>Bandeja</h1>
      <ul className="counts" aria-label="Casos abiertos por prioridad">
        {(Object.keys(PRIORITY_LABELS) as Priority[]).map((priority) => (
          <li key={priority} className={`badge priority-${priority}`}>
            {PRIORITY_LABELS[priority]}: {open.filter((item) => item.verdict.priority === priority).length}
          </li>
        ))}
      </ul>
      <InboxTools total={cases.length} />
      {cases.length === 0 && (
        <div className="empty">
          <h2>Todavía no hay mensajes</h2>
          <p>
            Cargá los 12 ejemplos para recorrer la bandeja, o escribí uno desde el <Link href="/">chat del cliente</Link>.
          </p>
        </div>
      )}
      {cases.length > 0 && open.length === 0 && <p className="empty">No queda nada abierto.</p>}
      <ol className="case-list">
        {open.map((item, index) => (
          <CaseCard key={item.id} item={item} position={index + 1} />
        ))}
      </ol>
      {resolved.length > 0 && (
        <section className="resolved">
          <h2>Resueltos ({resolved.length})</h2>
          <ul className="case-list">
            {resolved.map((item) => (
              <CaseCard key={item.id} item={item} position={null} />
            ))}
          </ul>
        </section>
      )}
      <AutoRefresh seconds={8} />
    </>
  );
}
