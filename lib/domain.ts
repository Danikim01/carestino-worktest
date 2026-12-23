import { z } from "zod";

export const NOW = "2027-03-10 09:00";

export const factsSchema = z.object({
  type: z.enum([
    "failure",
    "damaged_packaging",
    "wrong_damaged_or_missing",
    "address_change",
    "cancellation",
    "double_charge",
    "return",
    "praise_or_question",
    "unclear",
  ]),
  physicalRisk: z.boolean().describe("Alguien puede lastimarse si sigue usando el producto"),
  missingInfo: z.array(z.enum(["new_address", "clear_photo", "problem_description"])),
  customerDeadline: z
    .string()
    .nullable()
    .describe("Fecha límite del cliente como YYYY-MM-DD HH:MM, resuelta desde la fecha de recepción, o null"),
  purchaseDate: z
    .string()
    .nullable()
    .describe("Fecha de compra como YYYY-MM-DD, solo si está escrita en el ticket o el mensaje, o null"),
  photoFindings: z.string().nullable().describe("Qué se ve en la foto, o null"),
  thirdPartyNames: z.array(z.string()).describe("Nombres de otras personas que aparecen en la foto"),
  batch: z.string().nullable().describe("Lote mencionado, o null"),
  summary: z.string().describe("Una oración para el equipo"),
});

export type Facts = z.infer<typeof factsSchema>;

export type Order = { product: string | null; price: number | null; deliveredAt: string | null };

export type Priority = "risk" | "due_today" | "normal" | "low";

export type Coverage = {
  status: "covered" | "expired" | "not_applicable" | "to_confirm";
  until: string | null;
  estimated: boolean;
  detail: string;
};

export type Verdict = {
  priority: Priority;
  reason: string;
  dueAt: string | null;
  coverage: Coverage;
  action: string;
  isRefund: boolean;
  needsApproval: boolean;
  approvalReason: string | null;
  replyBy: string;
};

export const SAFETY_NOTICE =
  "Por seguridad, dejá de usar el producto ahora y no intentes repararlo. Tu caso ya está entre los primeros de la lista del equipo.";

export const TYPE_LABELS: Record<Facts["type"], string> = {
  failure: "Falla",
  damaged_packaging: "Embalaje dañado",
  wrong_damaged_or_missing: "Equivocado, dañado o faltante",
  address_change: "Cambio de dirección",
  cancellation: "Cancelación",
  double_charge: "Cobro duplicado",
  return: "Devolución",
  praise_or_question: "Consulta o felicitación",
  unclear: "No está claro",
};

export const PRIORITY_LABELS: Record<Priority, string> = {
  risk: "Riesgo",
  due_today: "Vence hoy",
  normal: "Normal",
  low: "Baja",
};

export const MISSING_INFO_LABELS: Record<Facts["missingInfo"][number], string> = {
  new_address: "Dirección nueva",
  clear_photo: "Foto clara",
  problem_description: "Descripción del problema",
};
