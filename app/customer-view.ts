import { NOW, TYPE_LABELS } from "../lib/domain.ts";
import type { Facts } from "../lib/domain.ts";
import type { Case, Message } from "../lib/db.ts";
import { explainCase } from "../lib/explain.ts";

const MISSING_REQUESTS: Record<Facts["missingInfo"][number], string> = {
  new_address: "Pasanos la dirección nueva completa: calle, número, localidad y código postal.",
  clear_photo: "Mandanos una foto más clara, con buena luz.",
  problem_description: "Contanos con tus palabras qué está pasando.",
};

export type CustomerView = {
  safety: boolean;
  messages: Message[];
  status: string[];
  replies: Message[];
  resolved: boolean;
};

export function customerView({ customer, order, messages, analysis, facts, verdict, status }: Case): CustomerView {
  const lastCustomer = messages.findLastIndex((message) => message.author === "customer");
  const replies = messages.slice(lastCustomer + 1);
  const understood =
    analysis === "pending"
      ? "Todavía lo estamos leyendo."
      : !facts || facts.type === "unclear"
        ? "Una persona del equipo va a leer tu mensaje."
        : `Entendimos que es sobre: ${TYPE_LABELS[facts.type]}.`;
  const next =
    replies.length || status === "resolved"
      ? []
      : [
          ...(analysis === "done" ? explainCase(facts, order, verdict, NOW) : []),
          `Te respondemos ${verdict.replyBy}.`,
          ...(facts?.missingInfo.map((item) => MISSING_REQUESTS[item]) ?? []),
        ];
  return {
    safety: facts?.physicalRisk ?? false,
    messages: messages.slice(0, lastCustomer + 1),
    status: [`Recibimos tu mensaje, ${customer.split(/\s+/)[0]}.`, understood, ...next],
    replies,
    resolved: status === "resolved",
  };
}
