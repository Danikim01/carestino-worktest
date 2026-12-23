"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { FormEvent, ReactNode } from "react";
import { TYPE_LABELS } from "../../../lib/domain.ts";
import type { Order } from "../../../lib/domain.ts";
import type { RefundDecision } from "../../../lib/db.ts";
import {
  approveRefund,
  close,
  dismissCaseRisk,
  markAction,
  markShipment,
  mergeDuplicate,
  regenerateDraft,
  rejectRefund,
  reply,
  requestRefundApproval,
  saveCaseData,
} from "../../actions.ts";

const DECISION_LABELS = { pending: "Pendiente", approved: "Aprobada", rejected: "Rechazada" } as const;

type Outcome = { ok: true } | { ok: false; error: string; missing?: string[] };

function useAction() {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<ReactNode>(null);

  function run(action: () => Promise<Outcome>, success: string, done?: () => void) {
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (result.ok) {
          setMessage(<p className="ok">{success}</p>);
          done?.();
          return;
        }
        setMessage(
          <div className="error">
            <p>{result.error}</p>
            {result.missing && (
              <ul>
                {result.missing.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
          </div>,
        );
      } catch {
        setMessage(<p className="error">No pudimos completar la acción. Probá de nuevo.</p>);
      }
    });
  }

  return { pending, run, status: <div aria-live="polite">{message}</div> };
}

export function CaseDataForm({ caseId, type, order }: { caseId: string; type: string; order: Order }) {
  const { pending, run, status } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(() => saveCaseData(caseId, form), "Cambios guardados.");
  }

  return (
    <form className="panel fields" onSubmit={submit} noValidate>
      <h2>Tipo y datos del pedido</h2>
      <label>
        Tipo
        <select key={type} name="type" defaultValue={type}>
          {!type && <option value="">Sin clasificar</option>}
          {Object.entries(TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Producto
        <input name="product" defaultValue={order.product ?? ""} maxLength={100} />
      </label>
      <label>
        Precio
        <input name="price" defaultValue={order.price ?? ""} inputMode="numeric" />
      </label>
      <label>
        Fecha y hora de entrega
        <input name="deliveredAt" type="datetime-local" defaultValue={order.deliveredAt?.replace(" ", "T") ?? ""} />
      </label>
      <button type="submit" className="secondary" disabled={pending}>
        {pending ? "Guardando..." : "Guardar cambios"}
      </button>
      {status}
    </form>
  );
}

export function ReplyForm({ caseId, draft }: { caseId: string; draft: string | null }) {
  const [text, setText] = useState(draft ?? "");
  const [seen, setSeen] = useState(draft);
  const { pending, run, status } = useAction();

  if (draft !== seen) {
    setSeen(draft);
    if (text === (seen ?? "")) setText(draft ?? "");
  }
  const newDraft = draft !== null && draft !== text;

  return (
    <form
      className="panel fields"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => reply(caseId, text), "Respuesta enviada. El cliente ya la ve en el chat.", () => setText(""));
      }}
    >
      <h2>Respuesta</h2>
      <label>
        Borrador (editalo antes de enviar)
        <textarea rows={7} maxLength={3000} value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      {newDraft && (
        <button type="button" className="secondary" onClick={() => setText(draft)}>
          Reemplazar mi texto por el borrador sugerido
        </button>
      )}
      <div className="row">
        <button type="submit" disabled={pending}>
          Enviar respuesta
        </button>
        <button
          type="button"
          className="secondary"
          disabled={pending}
          onClick={() => run(() => regenerateDraft(caseId), "Pedimos un borrador nuevo.")}
        >
          Generar borrador de nuevo
        </button>
      </div>
      {pending && <progress aria-label="Procesando" />}
      {status}
    </form>
  );
}

export function RefundForm(props: {
  caseId: string;
  decision: RefundDecision;
  approvalReason: string | null;
  refundDone: boolean;
  waiting: boolean;
  isManager: boolean;
}) {
  const { caseId, decision, approvalReason, refundDone, waiting, isManager } = props;
  const [reason, setReason] = useState("");
  const { pending, run, status } = useAction();
  const pendingDecision = decision.status === "pending";

  return (
    <form
      className="panel fields"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => rejectRefund(caseId, reason), "Devolución rechazada.", () => setReason(""));
      }}
    >
      <h2>Aprobación de la devolución</h2>
      <p className="flush">
        <strong>{DECISION_LABELS[decision.status]}.</strong> {approvalReason}
        {decision.reason && <span>. Motivo: {decision.reason}</span>}
      </p>
      {!isManager && (
        <p className="muted flush">Solo la persona encargada puede aprobar o rechazar. Cambiá el rol arriba.</p>
      )}
      <button
        type="button"
        disabled={pending || !isManager || decision.status === "approved"}
        onClick={() => run(() => approveRefund(caseId), "Devolución aprobada.")}
      >
        Aprobar devolución
      </button>
      <label>
        Motivo del rechazo
        <textarea
          rows={2}
          maxLength={500}
          value={reason}
          disabled={!isManager || refundDone || decision.status === "rejected"}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      <button type="submit" className="danger" disabled={pending || !isManager || refundDone || decision.status === "rejected"}>
        Rechazar devolución
      </button>
      {pendingDecision && (
        <button
          type="button"
          className="secondary"
          disabled={pending || waiting}
          onClick={() => run(() => requestRefundApproval(caseId), "Pedimos la aprobación.")}
        >
          {waiting ? "Aprobación ya pedida" : "Pedir aprobación a la persona encargada"}
        </button>
      )}
      {status}
    </form>
  );
}

export function RiskForm({ caseId, seenMessageId }: { caseId: string; seenMessageId: string }) {
  const [reason, setReason] = useState("");
  const { pending, run, status } = useAction();

  return (
    <form
      className="panel fields"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => dismissCaseRisk(caseId, reason, seenMessageId), "Riesgo descartado.");
      }}
    >
      <h2>¿Falsa alarma?</h2>
      <label>
        Motivo para descartar el riesgo físico
        <textarea rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      <button type="submit" className="danger" disabled={pending}>
        Descartar riesgo
      </button>
      {status}
    </form>
  );
}

export function MergeButton(props: { caseId: string; caseRef: string; targetId: string; targetRef: string }) {
  const { pending, run, status } = useAction();
  const router = useRouter();

  return (
    <>
      <button
        type="button"
        className="secondary"
        disabled={pending}
        onClick={() => {
          const warning = `Quien tenga el enlace de ${props.caseRef} va a ver todo el historial de ${props.targetRef}. ¿Confirmás que es la misma persona?`;
          if (!confirm(warning)) return;
          run(
            () => mergeDuplicate(props.caseId, props.targetId),
            "Casos unidos.",
            () => router.push(`/equipo/${props.targetId}`),
          );
        }}
      >
        Unir con {props.targetRef}
      </button>
      {status}
    </>
  );
}

export function CloseForm(props: {
  caseId: string;
  showShipment: boolean;
  shipmentStopped: boolean;
  actionDone: boolean;
  isRefund: boolean;
  refundBlocked: string | null;
}) {
  const { caseId, showShipment, shipmentStopped, actionDone, isRefund, refundBlocked } = props;
  const { pending, run, status } = useAction();
  const actionLabel = isRefund ? "Devolución hecha" : "Acción realizada";

  return (
    <div className="panel fields">
      <h2>Resolver</h2>
      {showShipment && (
        <button
          type="button"
          className="secondary"
          aria-pressed={shipmentStopped}
          disabled={pending}
          onClick={() => run(() => markShipment(caseId, !shipmentStopped), "Guardado.")}
        >
          {shipmentStopped ? "Envío frenado (desmarcar)" : "Marcar envío frenado"}
        </button>
      )}
      <button
        type="button"
        className="secondary"
        aria-pressed={actionDone}
        disabled={pending || refundBlocked !== null}
        onClick={() => run(() => markAction(caseId, !actionDone), "Guardado.")}
      >
        {actionDone ? `${actionLabel} (desmarcar)` : `Marcar ${actionLabel.toLowerCase()}`}
      </button>
      {refundBlocked && <p className="muted flush">{refundBlocked}</p>}
      <button type="button" disabled={pending} onClick={() => run(() => close(caseId), "Caso cerrado.")}>
        Cerrar caso
      </button>
      {status}
    </div>
  );
}
