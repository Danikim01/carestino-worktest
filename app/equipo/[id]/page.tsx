import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { getCase, listEvents } from "../../../lib/db.ts";
import type { Case } from "../../../lib/db.ts";
import { MISSING_INFO_LABELS, TYPE_LABELS } from "../../../lib/domain.ts";
import { AutoRefresh } from "../../auto-refresh.tsx";
import { STATUS_LABELS, formatDate, photoUrl } from "../../format.ts";
import { readRole } from "../../role.ts";
import { PriorityBadge } from "../priority-badge.tsx";
import { History } from "./history.tsx";
import {
  CaseDataForm,
  CloseForm,
  MergeButton,
  ReanalyzeButton,
  RefundForm,
  ReplyForm,
  RiskForm,
} from "./panel.tsx";

const APPROVAL_LABELS = { pending: "Pendiente", approved: "Aprobada", rejected: "Rechazada" } as const;

const COVERAGE_LABELS = {
  covered: "Cubierto",
  expired: "Vencido",
  not_applicable: "No aplica",
  to_confirm: "A confirmar",
} as const;

function FactList({ facts }: { facts: NonNullable<Case["facts"]> }) {
  const rows: [string, string][] = [
    ["Tipo", TYPE_LABELS[facts.type]],
    ["Riesgo físico", facts.physicalRisk ? "Sí" : "No"],
    ["Resumen", facts.summary || "-"],
    ["Falta", facts.missingInfo.map((key) => MISSING_INFO_LABELS[key]).join(", ") || "Nada"],
    ["Fecha límite del cliente", facts.customerDeadline ? formatDate(facts.customerDeadline) : "-"],
    ["Fecha de compra", facts.purchaseDate ? formatDate(facts.purchaseDate) : "-"],
    ["Lote", facts.batch ?? "-"],
    ["En la foto", facts.photoFindings ?? "-"],
    ["Otras personas en la foto", facts.thirdPartyNames.join(", ") || "-"],
  ];
  return (
    <dl>
      {rows.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function TeamCasePage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const requested = (await params).id;
  const found = await getCase(requested);
  if (!found) notFound();
  if (found.id !== requested) redirect(`/equipo/${found.id}`);
  const { id, revision, order, verdict, facts, analysis, status, refundDecision, duplicateOf } = found;
  const isManager = (await readRole()) === "manager";
  const refundBlocked =
    !verdict.needsApproval || refundDecision.status === "approved"
      ? null
      : refundDecision.status === "rejected"
        ? "La devolución se rechazó: no hay nada que marcar."
        : "La devolución se puede marcar cuando la persona encargada la apruebe.";
  const resolved = status === "resolved";

  return (
    <>
      <p>
        <Link href="/equipo">Volver a la bandeja</Link>
      </p>
      <h1>
        {found.ref} · {found.customer}
      </h1>
      <div className="case-head">
        <PriorityBadge priority={verdict.priority} />
        <strong>{verdict.reason}</strong>
        {verdict.dueAt && <span>Vence {formatDate(verdict.dueAt)}</span>}
        <span className="case-status">{STATUS_LABELS[status]}</span>
      </div>
      {duplicateOf && (
        <div className="warning duplicate">
          <p>
            Posible repetido de <Link href={`/equipo/${duplicateOf.id}`}>{duplicateOf.ref}</Link>: coinciden el nombre
            y el producto.
          </p>
          <MergeButton
            caseId={id}
            revision={revision}
            caseRef={found.ref}
            targetId={duplicateOf.id}
            targetRef={duplicateOf.ref}
            targetRevision={duplicateOf.revision}
          />
        </div>
      )}
      {analysis === "failed" && (
        <div className="warning duplicate">
          <p>No pudimos analizar el mensaje. Leelo y elegí el tipo a mano.</p>
          {!resolved && <ReanalyzeButton caseId={id} revision={revision} />}
        </div>
      )}
      {analysis === "pending" && <p className="warning">El análisis todavía está pendiente.</p>}
      {found.draftWarning && <p className="warning">{found.draftWarning}</p>}

      <div className="detail">
        <div className="column">
          <section className="panel">
            <h2>Mensajes</h2>
            <ol className="messages" aria-live="polite">
              {found.messages.map((message) => (
                <li
                  key={message.id}
                  className={message.author === "team" ? "bubble bubble-own" : "bubble bubble-team"}
                >
                  <span className="bubble-author">{message.author === "team" ? "Equipo" : found.customer}</span>
                  <p>{message.text}</p>
                  {message.photo && (
                    <a href={photoUrl(message.photo)} target="_blank" rel="noreferrer">
                      <img src={photoUrl(message.photo)} alt="Foto del cliente (abrir en grande)" />
                    </a>
                  )}
                  <time dateTime={message.sentAt}>{formatDate(message.sentAt)}</time>
                </li>
              ))}
            </ol>
          </section>
          <section className="panel">
            <h2>Qué entendimos</h2>
            {facts ? <FactList facts={facts} /> : <p>Sin datos: revisar a mano.</p>}
          </section>
        </div>

        <div className="column">
          <section className="panel">
            <h2>Qué corresponde</h2>
            <dl>
              <div>
                <dt>Acción</dt>
                <dd>{verdict.action}</dd>
              </div>
              <div>
                <dt>Cobertura: {COVERAGE_LABELS[verdict.coverage.status]}</dt>
                <dd>{verdict.coverage.detail}</dd>
              </div>
              <div>
                <dt>Aprobación</dt>
                <dd>
                  {!verdict.needsApproval
                    ? "No hace falta"
                    : `${APPROVAL_LABELS[refundDecision.status]}. ${verdict.approvalReason}`}
                  {refundDecision.reason && `. Motivo del rechazo: ${refundDecision.reason}`}
                </dd>
              </div>
            </dl>
          </section>
          {resolved ? (
            <p className="ok">Caso resuelto. Si el cliente vuelve a escribir, se reabre.</p>
          ) : (
            <>
              <ReplyForm key={`reply-${id}`} caseId={id} revision={revision} draft={found.draft} />
              {verdict.needsApproval && (
                <RefundForm
                  key={`refund-${id}`}
                  caseId={id}
                  revision={revision}
                  declaredPrice={order.priceConfirmed === false ? order.price : null}
                  decision={refundDecision}
                  approvalReason={verdict.approvalReason}
                  refundDone={found.actionDone}
                  waiting={status === "awaiting_approval"}
                  isManager={isManager}
                />
              )}
              <CloseForm
                caseId={id}
                revision={revision}
                showShipment={facts?.type === "cancellation" && (verdict.shipment !== "delivered" || found.shipmentStopped)}
                shipmentStopped={found.shipmentStopped}
                actionDone={found.actionDone}
                isRefund={verdict.isRefund}
                refundBlocked={refundBlocked}
              />
              <RiskForm
                key={`risk-${id}-${facts?.physicalRisk ?? false}`}
                caseId={id}
                revision={revision}
                raised={facts?.physicalRisk ?? false}
              />
              <CaseDataForm
                key={`data-${id}`}
                caseId={id}
                revision={revision}
                type={facts?.type ?? ""}
                order={order}
                askRisk={analysis !== "done" && !facts?.physicalRisk}
              />
            </>
          )}
        </div>
      </div>
      <History events={await listEvents(id)} />
      <AutoRefresh />
    </>
  );
}
