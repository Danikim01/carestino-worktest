import { policyText } from "./domain.ts";
import type { Facts, Order, PolicyTopic, Verdict } from "./domain.ts";
import { LIMITS, clockLabel, parseDay, showDay } from "./rules.ts";

type Section = [PolicyTopic, string[]];

function cutoffLines(type: Facts["type"], order: Order, shipment: Verdict["shipment"], now: string): string[] {
  const day = parseDay(order.deliveredAt?.slice(0, 10) ?? null);
  if (!day || shipment === "unknown") return ["¿Qué día está programada la entrega? Lo necesitamos para ver si estás a tiempo."];
  const today = day === now.slice(0, 10);
  const hour = clockLabel(LIMITS.cutoffTime);
  const request = type === "cancellation" ? "La cancelación la" : "El cambio de dirección lo";
  if (shipment === "delivered") {
    const action = type === "cancellation" ? "cancelar" : "cambiar la dirección";
    return [
      `Tu entrega estaba programada para ${today ? "hoy, más temprano" : `el ${showDay(day)}`}, así que ya no se puede ${action}.`,
      "Una persona del equipo va a ver cómo seguir.",
    ];
  }
  if (shipment === "late") {
    return [
      `Tu entrega ${today ? "es hoy" : `era el ${showDay(day)}`} y el corte de las ${hour} de ese día ya pasó.`,
      "Una persona del equipo va a ver si todavía se puede hacer algo, pero no lo podemos asegurar.",
    ];
  }
  return [
    today
      ? `Tu entrega es hoy, así que estás a tiempo hasta las ${hour}.`
      : `Tu entrega es el ${showDay(day)}, así que estás a tiempo hasta las ${hour} de ese día.`,
    `${request} tiene que confirmar una persona del equipo.`,
  ];
}

function replacementLines({ status, until }: Verdict["coverage"]): string[] {
  if (!until) return ["¿Qué día recibiste el pedido? Lo necesitamos para ver el plazo."];
  return status === "covered"
    ? [
        `Tenés tiempo de avisarnos hasta el ${showDay(until)}, así que llegaste a tiempo.`,
        "La reposición la decide una persona del equipo.",
      ]
    : [`El plazo para avisarnos venció el ${showDay(until)}.`, "Una persona del equipo va a revisar tu caso."];
}

function warrantyLines({ status, until, estimated }: Verdict["coverage"]): string[] {
  if (!until) return ["¿Nos pasás la fecha de compra o el ticket? Lo necesitamos para ver la garantía."];
  const covered = status === "covered";
  const when = estimated
    ? `No tenemos la fecha de compra. Estimando con la entrega, la garantía ${covered ? "llegaría hasta" : "habría vencido"} el ${showDay(until)}; con el ticket lo podemos verificar.`
    : `Según la fecha de compra, tu garantía ${covered ? "está vigente hasta" : "venció"} el ${showDay(until)}.`;
  return [when, "Una persona del equipo va a revisar la falla antes de definir cómo seguir."];
}

function refundLines({ price, priceConfirmed }: Order, needsApproval: boolean): string[] {
  if (price !== null && priceConfirmed === false)
    return ["El equipo tiene que verificar el precio del pedido antes de definir la devolución."];
  if (price === null) return ["No tenemos el precio del pedido, así que el equipo lo tiene que verificar antes."];
  return needsApproval
    ? ["Tu pedido supera ese monto, así que la devolución la tiene que aprobar la persona encargada."]
    : ["Tu pedido no supera ese monto. La devolución igual la decide una persona del equipo."];
}

function caseSections(facts: Facts, order: Order, verdict: Verdict, now: string): Section[] {
  const refund: Section = ["refund_approval", refundLines(order, verdict.needsApproval)];
  switch (facts.type) {
    case "cancellation":
    case "address_change": {
      const cutoff: Section = ["shipping_cutoff", cutoffLines(facts.type, order, verdict.shipment, now)];
      return verdict.needsApproval ? [cutoff, refund] : [cutoff];
    }
    case "return":
    case "double_charge":
      return [refund];
    case "wrong_damaged_or_missing":
      return [["replacement", replacementLines(verdict.coverage)]];
    case "damaged_packaging":
      return [["replacement", ["Como el producto está sano y lo dañado es el embalaje, no corresponde reposición."]]];
    case "failure":
      return [["warranty", warrantyLines(verdict.coverage)]];
    case "praise_or_question":
    case "unclear":
      return [];
  }
}

export function explainCase(facts: Facts | null, order: Order, verdict: Verdict, now: string): string[] {
  if (!facts) return [];
  const sections = caseSections(facts, order, verdict, now);
  const shown = sections.map(([topic]) => topic);
  const priority =
    facts.physicalRisk && verdict.coverage.status === "expired"
      ? ["Como es un tema de seguridad, revisamos tu caso con prioridad, más allá de los plazos."]
      : [];
  return [
    ...priority,
    ...sections.flatMap(([topic, lines]) => [policyText(topic), ...lines]),
    ...[...new Set(facts.policyTopics)].filter((topic) => !shown.includes(topic)).map(policyText),
  ];
}
