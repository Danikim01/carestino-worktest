import type { CaseEvent } from "../../../lib/db.ts";
import { formatDate } from "../../format.ts";

const EVENT_LABELS: Record<CaseEvent["kind"], string> = {
  type_changed: "Tipo corregido",
  order_edited: "Pedido editado",
  reply_sent: "Respuesta enviada",
  action_marked: "Acción marcada",
  shipment_marked: "Envío",
  approval_requested: "Aprobación pedida",
  approved: "Devolución aprobada",
  rejected: "Devolución rechazada",
  risk_dismissed: "Riesgo descartado",
  merged: "Casos unidos",
  closed: "Caso cerrado",
  reopened: "Caso reabierto",
  price_confirmed: "Precio confirmado",
  risk_raised: "Riesgo marcado",
  name_confirmed: "Nombre de otra persona confirmado",
};

const ROLE_LABELS: Record<CaseEvent["role"], string> = {
  agent: "Atención",
  manager: "Persona encargada",
  customer: "Cliente",
};

function Detail({ event }: { event: CaseEvent }) {
  if (event.kind !== "reply_sent") return event.detail ? <p>{event.detail}</p> : null;
  if (event.draft === null || event.draft === event.detail)
    return (
      <>
        <p className="muted flush">
          {event.draft === null ? "Escrita sin borrador de la IA." : "Se envió igual a lo que propuso la IA."}
        </p>
        <p>{event.detail}</p>
      </>
    );
  return (
    <dl>
      <div>
        <dt>IA propuso</dt>
        <dd>{event.draft}</dd>
      </div>
      <div>
        <dt>Se envió (editada)</dt>
        <dd>{event.detail}</dd>
      </div>
    </dl>
  );
}

export function History({ events }: { events: CaseEvent[] }) {
  return (
    <section className="panel history">
      <h2>Historial</h2>
      {events.length === 0 ? (
        <p className="muted flush">Todavía no hay decisiones registradas.</p>
      ) : (
        <ol>
          {events.map((event, index) => (
            <li key={index}>
              <p className="history-head">
                <strong>{EVENT_LABELS[event.kind]}</strong>
                <span>
                  {ROLE_LABELS[event.role]} · <time dateTime={event.at}>{formatDate(event.at)}</time>
                </span>
              </p>
              <Detail event={event} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
