import type { Coverage, Facts, Order, Priority, Shipment, Verdict } from "./domain.ts";

export const LIMITS = {
  approvalPrice: 100000,
  cutoffTime: "12:00",
  shippingTime: "14:00",
  claimWindowDays: 10,
  warrantyYears: 1,
};

export const clockLabel = (time: string) => time.replace(/^0/, "").replace(":00", "");
export const formatMoney = (amount: number) => `$${amount.toLocaleString("es-AR")}`;

const PRIORITY_RANK: Record<Priority, number> = { risk: 0, due_today: 1, normal: 2, low: 3 };
const REFUND_TYPES: Facts["type"][] = ["cancellation", "double_charge", "return"];

function parseDateTime(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value.replace(" ", "T")}Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 16).replace("T", " ") === value ? value : null;
}

export function parseDay(value: string | null): string | null {
  return value && parseDateTime(`${value} 00:00`) ? value : null;
}

function shiftDay(day: string, years: number, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year + years, month - 1, date + days)).toISOString().slice(0, 10);
}

export const showDay = (day: string) => day.split("-").reverse().join("/");

function coverageOf(facts: Facts, deliveryDay: string | null, today: string): Coverage {
  const none = (status: "not_applicable" | "to_confirm", detail: string): Coverage => ({
    status,
    until: null,
    estimated: false,
    detail,
  });
  const window = (until: string, estimated: boolean, label: string): Coverage => {
    const covered = today <= until;
    return {
      status: covered ? "covered" : "expired",
      until,
      estimated,
      detail: `${label} ${covered ? "vigente hasta" : "vencido el"} ${showDay(until)}${estimated ? " (estimado con la fecha de entrega)" : ""}`,
    };
  };

  if (facts.type === "failure") {
    const purchaseDay = parseDay(facts.purchaseDate);
    const start = purchaseDay ?? deliveryDay;
    if (!start) return none("to_confirm", "Dato a confirmar: fecha de compra");
    return window(shiftDay(start, LIMITS.warrantyYears, 0), !purchaseDay, "Plazo de garantía");
  }
  if (facts.type === "wrong_damaged_or_missing") {
    if (!deliveryDay) return none("to_confirm", "Dato a confirmar: fecha de entrega");
    return window(shiftDay(deliveryDay, 0, LIMITS.claimWindowDays), false, `Plazo de ${LIMITS.claimWindowDays} días`);
  }
  if (facts.type === "unclear") return none("to_confirm", "Dato a confirmar: cuál es el problema");
  if (facts.type === "damaged_packaging") return none("not_applicable", "Producto sano: no corresponde reposición");
  return none("not_applicable", "No aplica cobertura");
}

function shipmentOf(deliveredAt: string | null, deliveryDay: string | null, now: string): Shipment {
  if (!deliveryDay) return "unknown";
  if (deliveredAt! <= now) return "delivered";
  return now > `${deliveryDay} ${LIMITS.cutoffTime}` ? "late" : "in_time";
}

function actionFor(facts: Facts, coverage: Coverage, cutoff: string | null, shipment: Shipment | null): string {
  const late = shipment === "late";
  if (facts.physicalRisk) {
    return coverage.status === "covered"
      ? "Indicar que deje de usar el producto y reemplazarlo."
      : `Indicar que deje de usar el producto. ${coverage.detail}: revisar el caso sin prometer reemplazo.`;
  }
  const cutoffLabel = clockLabel(LIMITS.cutoffTime);

  if (shipment === "delivered") {
    const request = facts.type === "cancellation" ? "la cancelación" : "el cambio de dirección";
    return `La entrega ya pasó: no prometer ${request}. Confirmar con el cliente qué recibió.`;
  }

  switch (facts.type) {
    case "cancellation":
      if (!cutoff) return "Frenar el envío si todavía no salió y confirmar la fecha de entrega.";
      return late
        ? `Ya pasó el corte de las ${cutoffLabel}: no prometer la cancelación. Consultar si el envío se puede frenar.`
        : "Frenar el envío ahora y procesar la devolución después.";
    case "address_change": {
      if (late) return `Ya pasó el corte de las ${cutoffLabel}: no prometer el cambio de dirección.`;
      const change = facts.missingInfo.includes("new_address")
        ? "Pedir la dirección nueva y cambiarla"
        : "Cambiar la dirección";
      return cutoff
        ? `${change} antes del ${showDay(cutoff.slice(0, 10))} a las ${cutoffLabel}.`
        : `${change} solo después de confirmar la fecha de entrega.`;
    }
    case "failure":
    case "wrong_damaged_or_missing":
      if (coverage.status === "covered") {
        return facts.type === "failure"
          ? "Coordinar la revisión por garantía."
          : "Coordinar el cambio o el envío de lo que falta.";
      }
      if (coverage.status === "expired") return `${coverage.detail}: informarlo sin prometer cambio.`;
      return "Confirmar las fechas antes de prometer algo.";
    case "damaged_packaging":
      return "Pedir disculpas por el embalaje. No corresponde reposición.";
    case "double_charge":
      return "Verificar el cobro duplicado antes de resolverlo.";
    case "return":
      return "Revisar el pedido sin prometer nada.";
    case "praise_or_question":
      return "Responder la consulta.";
    case "unclear":
      return "Pedir los datos que faltan para entender el problema.";
  }
}

export function evaluate(facts: Facts | null, order: Order, now: string): Verdict {
  const today = now.slice(0, 10);
  const cutoffLabel = clockLabel(LIMITS.cutoffTime);
  const replyByNoon = `hoy antes de las ${cutoffLabel}`;
  const beforeNoon = now < `${today} ${LIMITS.cutoffTime}`;

  if (!facts) {
    return {
      priority: "due_today",
      reason: "Revisar a mano",
      dueAt: null,
      coverage: { status: "to_confirm", until: null, estimated: false, detail: "Dato a confirmar" },
      action: "Leer los mensajes y revisar a mano.",
      shipment: null,
      isRefund: false,
      needsApproval: false,
      approvalReason: null,
      replyBy: beforeNoon ? replyByNoon : "hoy",
    };
  }

  const deliveryDay = parseDay(order.deliveredAt?.slice(0, 10) ?? null);
  const hasCutoff = facts.type === "cancellation" || facts.type === "address_change";
  const cutoff = hasCutoff && deliveryDay ? `${deliveryDay} ${LIMITS.cutoffTime}` : null;
  const shipment = hasCutoff ? shipmentOf(order.deliveredAt, deliveryDay, now) : null;
  const closed = shipment === "late" || shipment === "delivered";

  let priority: Priority = "normal";
  let reason = "Sin urgencia";
  if (facts.physicalRisk) {
    priority = "risk";
    reason = "Riesgo físico: puede lastimarse si sigue usando el producto";
  } else if (hasCutoff && !cutoff) {
    priority = "due_today";
    reason = "Sin fecha de entrega: confirmar hoy";
  } else if (shipment === "delivered") {
    reason = "La entrega ya pasó";
  } else if (shipment === "late") {
    reason = `El corte de las ${cutoffLabel} ya pasó`;
  } else if (cutoff && deliveryDay === today) {
    priority = "due_today";
    reason = `El corte es hoy a las ${cutoffLabel}`;
  } else if (cutoff) {
    reason = "Todavía hay tiempo antes del corte";
  } else if (facts.type === "praise_or_question") {
    priority = "low";
    reason = "Consulta o felicitación";
  } else if (facts.type === "unclear") {
    reason = "Falta información para entender el problema";
  }

  const coverage = coverageOf(facts, deliveryDay, today);
  const isRefund = REFUND_TYPES.includes(facts.type);
  const declared = order.price !== null && order.priceConfirmed === false;
  const needsApproval =
    isRefund && !(order.price !== null && !declared && order.price <= LIMITS.approvalPrice);
  const approvalReason = !needsApproval
    ? null
    : order.price === null
      ? "Precio sin confirmar: la devolución necesita aprobación"
      : declared
        ? `Precio de ${formatMoney(order.price)} declarado por el cliente, sin confirmar: la devolución necesita aprobación`
        : `La devolución supera ${formatMoney(LIMITS.approvalPrice)}`;

  return {
    priority,
    reason,
    dueAt: facts.physicalRisk ? parseDateTime(facts.customerDeadline) : closed ? null : cutoff,
    coverage,
    action: actionFor(facts, coverage, cutoff, shipment),
    shipment,
    isRefund,
    needsApproval,
    approvalReason,
    replyBy: (priority === "risk" || priority === "due_today") && beforeNoon ? replyByNoon : "hoy",
  };
}

type SortableCase = { verdict: Verdict; type: Facts["type"] | null; firstReceivedAt: string };

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function compareCases(a: SortableCase, b: SortableCase): number {
  const unclearFirst = (c: SortableCase) => (c.verdict.priority === "normal" && c.type === "unclear" ? 0 : 1);
  return (
    PRIORITY_RANK[a.verdict.priority] - PRIORITY_RANK[b.verdict.priority] ||
    compareText(a.verdict.dueAt ?? "9999", b.verdict.dueAt ?? "9999") ||
    unclearFirst(a) - unclearFirst(b) ||
    compareText(a.firstReceivedAt, b.firstReceivedAt)
  );
}
