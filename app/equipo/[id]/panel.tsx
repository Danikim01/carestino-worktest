"use client";

import { useState, useTransition } from "react";
import type { FormEvent, ReactNode } from "react";
import { TYPE_LABELS } from "../../../lib/domain.ts";
import type { Order } from "../../../lib/domain.ts";
import { approveRefund, close, markAction, regenerateDraft, reply, saveCaseData } from "../../actions.ts";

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

export function CloseForm(props: {
  caseId: string;
  actionDone: boolean;
  needsApproval: boolean;
  approved: boolean;
  isManager: boolean;
}) {
  const { caseId, actionDone, needsApproval, approved, isManager } = props;
  const { pending, run, status } = useAction();

  return (
    <div className="panel fields">
      <h2>Resolver</h2>
      <button
        type="button"
        className="secondary"
        aria-pressed={actionDone}
        disabled={pending}
        onClick={() => run(() => markAction(caseId, !actionDone), actionDone ? "Acción desmarcada." : "Acción marcada.")}
      >
        {actionDone ? "Acción realizada (desmarcar)" : "Marcar acción realizada"}
      </button>
      {needsApproval && (
        <>
          <button
            type="button"
            disabled={pending || approved || !isManager}
            onClick={() => run(() => approveRefund(caseId), "Devolución aprobada.")}
          >
            {approved ? "Devolución aprobada" : "Aprobar devolución"}
          </button>
          {!approved && !isManager && <p className="muted">Solo la persona encargada puede aprobarla.</p>}
        </>
      )}
      <button type="button" disabled={pending} onClick={() => run(() => close(caseId), "Caso cerrado.")}>
        Cerrar caso
      </button>
      {status}
    </div>
  );
}
