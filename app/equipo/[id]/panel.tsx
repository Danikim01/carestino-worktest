"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { FormEvent, ReactNode } from "react";
import { TYPE_LABELS } from "../../../lib/domain.ts";
import { formatMoney } from "../../../lib/rules.ts";
import type { Order } from "../../../lib/domain.ts";
import type { RefundDecision } from "../../../lib/db.ts";
import {
  approveRefund,
  close,
  confirmCasePrice,
  dismissCaseRisk,
  markAction,
  markShipment,
  mergeDuplicate,
  raiseCaseRisk,
  reanalyze,
  regenerateDraft,
  rejectRefund,
  reply,
  requestRefundApproval,
  saveCaseData,
} from "../../actions.ts";
import type { Result } from "../../actions.ts";

const DECISION_LABELS = { pending: "Pendiente", approved: "Aprobada", rejected: "Rechazada" } as const;

function useSeen(revision: number) {
  const [held, setHeld] = useState<number | null>(null);
  return {
    seen: held ?? revision,
    hold: () => setHeld((current) => current ?? revision),
    release: () => setHeld(null),
  };
}

function useAction(settled?: () => void) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<ReactNode>(null);

  function run(action: () => Promise<Result>, success: string, done?: () => void) {
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await action();
        settled?.();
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

export function CaseDataForm(props: {
  caseId: string;
  revision: number;
  type: string;
  order: Order;
  askRisk: boolean;
}) {
  const { caseId, revision, type, order, askRisk } = props;
  const { seen, hold, release } = useSeen(revision);
  const { pending, run, status } = useAction(release);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const values: Record<string, string> = {
    type,
    product: order.product ?? "",
    price: String(order.price ?? ""),
    deliveredAt: order.deliveredAt?.replace(" ", "T") ?? "",
    ...edits,
  };
  const bind = (name: string) => ({
    name,
    value: values[name],
    onChange: (event: { target: { value: string } }) => {
      const { value } = event.target;
      hold();
      setEdits((current) => ({ ...current, [name]: value }));
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(() => saveCaseData(caseId, seen, form), "Cambios guardados.", () => setEdits({}));
  }

  return (
    <form className="panel fields" onSubmit={submit} noValidate>
      <h2>Tipo y datos del pedido</h2>
      <label>
        Tipo
        <select {...bind("type")}>
          {!type && <option value="">Sin clasificar</option>}
          {Object.entries(TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {askRisk && (
        <fieldset className="choice">
          <legend>¿Hay riesgo físico?</legend>
          <label>
            <input type="radio" name="risk" value="yes" onChange={hold} required />
            Sí
          </label>
          <label>
            <input type="radio" name="risk" value="no" onChange={hold} required />
            No
          </label>
        </fieldset>
      )}
      <label>
        Producto
        <input {...bind("product")} maxLength={100} />
      </label>
      <label>
        Precio
        <input {...bind("price")} inputMode="numeric" />
      </label>
      {order.price !== null && order.priceConfirmed === false && (
        <p className="muted flush">Precio declarado por el cliente, sin confirmar.</p>
      )}
      <label>
        Fecha y hora de entrega
        <input {...bind("deliveredAt")} type="datetime-local" />
      </label>
      <button type="submit" className="secondary" disabled={pending}>
        {pending ? "Guardando..." : "Guardar cambios"}
      </button>
      {status}
    </form>
  );
}

export function ReplyForm({ caseId, revision, draft }: { caseId: string; revision: number; draft: string | null }) {
  const [text, setText] = useState(draft ?? "");
  const [shown, setShown] = useState(draft);
  const { seen, hold, release } = useSeen(revision);
  const { pending, run, status } = useAction(release);

  if (draft !== shown) {
    setShown(draft);
    if (text === (shown ?? "")) setText(draft ?? "");
  }
  const newDraft = draft !== null && draft !== text;

  async function send() {
    const result = await reply(caseId, seen, text);
    if (result.ok || !result.confirmNames || !confirm(result.error)) return result;
    return reply(caseId, seen, text, true);
  }

  return (
    <form
      className="panel fields"
      onSubmit={(event) => {
        event.preventDefault();
        run(send, "Respuesta enviada. El cliente ya la ve en el chat.", () => setText(""));
      }}
    >
      <h2>Respuesta</h2>
      <label>
        Borrador (editalo antes de enviar)
        <textarea
          rows={7}
          maxLength={3000}
          value={text}
          onChange={(event) => {
            hold();
            setText(event.target.value);
          }}
        />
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
          onClick={() => run(() => regenerateDraft(caseId, revision), "Pedimos un borrador nuevo.")}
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
  revision: number;
  declaredPrice: number | null;
  decision: RefundDecision;
  approvalReason: string | null;
  refundDone: boolean;
  waiting: boolean;
  isManager: boolean;
}) {
  const { caseId, revision, declaredPrice, decision, approvalReason, refundDone, waiting, isManager } = props;
  const [reason, setReason] = useState("");
  const { seen, hold, release } = useSeen(revision);
  const { pending, run, status } = useAction(release);
  const pendingDecision = decision.status === "pending";

  return (
    <form
      className="panel fields"
      onSubmit={(event) => {
        event.preventDefault();
        run(() => rejectRefund(caseId, seen, reason), "Devolución rechazada.", () => setReason(""));
      }}
    >
      <h2>Aprobación de la devolución</h2>
      <p className="flush">
        <strong>{DECISION_LABELS[decision.status]}.</strong> {approvalReason}
        {decision.reason && <span>. Motivo: {decision.reason}</span>}
      </p>
      {declaredPrice !== null && (
        <button
          type="button"
          className="secondary"
          disabled={pending}
          onClick={() => run(() => confirmCasePrice(caseId, seen), "Precio confirmado.")}
        >
          Confirmar precio de {formatMoney(declaredPrice)}
        </button>
      )}
      {!isManager && (
        <p className="muted flush">Solo la persona encargada puede aprobar o rechazar. Cambiá el rol arriba.</p>
      )}
      <button
        type="button"
        disabled={pending || !isManager || decision.status === "approved"}
        onClick={() => run(() => approveRefund(caseId, seen), "Devolución aprobada.")}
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
          onChange={(event) => {
            hold();
            setReason(event.target.value);
          }}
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
          onClick={() => run(() => requestRefundApproval(caseId, seen), "Pedimos la aprobación.")}
        >
          {waiting ? "Aprobación ya pedida" : "Pedir aprobación a la persona encargada"}
        </button>
      )}
      {status}
    </form>
  );
}

export function RiskForm({ caseId, revision, raised }: { caseId: string; revision: number; raised: boolean }) {
  const [reason, setReason] = useState("");
  const { seen, hold, release } = useSeen(revision);
  const { pending, run, status } = useAction(release);

  return (
    <form
      className="panel fields"
      onSubmit={(event) => {
        event.preventDefault();
        const action = raised ? dismissCaseRisk : raiseCaseRisk;
        run(() => action(caseId, seen, reason), raised ? "Riesgo descartado." : "Riesgo marcado.", () => setReason(""));
      }}
    >
      <h2>{raised ? "¿Falsa alarma?" : "¿Hay riesgo físico?"}</h2>
      <label>
        {raised ? "Motivo para descartar el riesgo físico" : "Motivo para marcar el riesgo físico"}
        <textarea
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(event) => {
            hold();
            setReason(event.target.value);
          }}
        />
      </label>
      <button type="submit" className="danger" disabled={pending}>
        {raised ? "Descartar riesgo" : "Marcar riesgo físico"}
      </button>
      {status}
    </form>
  );
}

export function ReanalyzeButton({ caseId, revision }: { caseId: string; revision: number }) {
  const { pending, run, status } = useAction();

  return (
    <>
      <button
        type="button"
        className="secondary"
        disabled={pending}
        onClick={() => run(() => reanalyze(caseId, revision), "Volvimos a analizar el caso.")}
      >
        {pending ? "Analizando..." : "Volver a analizar"}
      </button>
      {status}
    </>
  );
}

export function MergeButton(props: {
  caseId: string;
  revision: number;
  caseRef: string;
  targetId: string;
  targetRef: string;
  targetRevision: number;
}) {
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
            () => mergeDuplicate(props.caseId, props.targetId, props.revision, props.targetRevision),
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
  revision: number;
  showShipment: boolean;
  shipmentStopped: boolean;
  actionDone: boolean;
  isRefund: boolean;
  refundBlocked: string | null;
}) {
  const { caseId, revision, showShipment, shipmentStopped, actionDone, isRefund, refundBlocked } = props;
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
          onClick={() => run(() => markShipment(caseId, revision, !shipmentStopped), "Guardado.")}
        >
          {shipmentStopped ? "Envío frenado (desmarcar)" : "Marcar envío frenado"}
        </button>
      )}
      <button
        type="button"
        className="secondary"
        aria-pressed={actionDone}
        disabled={pending || refundBlocked !== null}
        onClick={() => run(() => markAction(caseId, revision, !actionDone), "Guardado.")}
      >
        {actionDone ? `${actionLabel} (desmarcar)` : `Marcar ${actionLabel.toLowerCase()}`}
      </button>
      {refundBlocked && <p className="muted flush">{refundBlocked}</p>}
      <button type="button" disabled={pending} onClick={() => run(() => close(caseId, revision), "Caso cerrado.")}>
        Cerrar caso
      </button>
      {status}
    </div>
  );
}
