import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NOW, TYPE_LABELS, factsSchema } from "./domain.ts";
import type { Facts, Order, Verdict } from "./domain.ts";
import { namesThirdParty } from "./names.ts";
import { compareCases, evaluate, formatMoney } from "./rules.ts";

export type Message = { id: string; author: "customer" | "team"; text: string; photo: string | null; sentAt: string };
export type Role = "agent" | "manager";
export type CaseStatus = "open" | "awaiting_approval" | "resolved";
export type Analysis = "pending" | "done" | "failed";
export type RefundDecision = { status: "pending" | "approved" | "rejected"; reason: string | null };
export type EventKind =
  | "type_changed"
  | "order_edited"
  | "reply_sent"
  | "action_marked"
  | "shipment_marked"
  | "approval_requested"
  | "approved"
  | "rejected"
  | "risk_dismissed"
  | "merged"
  | "closed"
  | "reopened"
  | "price_confirmed"
  | "risk_raised"
  | "name_confirmed";
export type CaseEvent = {
  kind: EventKind;
  role: Role | "customer";
  at: string;
  detail: string;
  draft: string | null;
};
export type CaseRef = { id: string; ref: string; revision: number };

export const STALE_ERROR = "El caso cambió mientras lo mirabas. Revisalo y probá de nuevo.";
export const THIRD_PARTY_ERROR = "La respuesta nombra a otra persona que aparece en la foto. Confirmá si la enviás igual.";
const RESOLVED_ERROR = "El caso ya está resuelto.";
const ANALYSIS_TIMEOUT_MS = 90_000;
export type Case = {
  id: string;
  ref: string;
  revision: number;
  riskReviews: Record<string, string>;
  customer: string;
  order: Order;
  messages: Message[];
  analysis: Analysis;
  facts: Facts | null;
  verdict: Verdict;
  draft: string | null;
  draftWarning: string | null;
  actionDone: boolean;
  shipmentStopped: boolean;
  shipmentMarkRequired: boolean;
  refundDecision: RefundDecision;
  replyOwed: boolean;
  unreviewed: Message[] | null;
  duplicateOf: CaseRef | null;
  status: CaseStatus;
};

type CaseRow = {
  id: string;
  ref: string;
  customer: string;
  customer_key: string;
  product: string | null;
  product_key: string | null;
  price: number | null;
  delivered_at: string | null;
  analysis: Analysis;
  facts: string | null;
  draft: string | null;
  draft_warning: string | null;
  action_done: number;
  shipment_stopped: number;
  refund_status: RefundDecision["status"];
  refund_reason: string | null;
  reply_after_seq: number;
  merged_into: string | null;
  status: CaseStatus;
  revision: number;
  price_confirmed: number;
  analysis_since: number;
};

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY,
    ref TEXT NOT NULL,
    customer TEXT NOT NULL,
    customer_key TEXT NOT NULL,
    product TEXT,
    product_key TEXT,
    price INTEGER,
    delivered_at TEXT,
    analysis TEXT NOT NULL DEFAULT 'pending',
    facts TEXT,
    draft TEXT,
    draft_warning TEXT,
    action_done INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open'
  );
  CREATE TABLE IF NOT EXISTS messages (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    case_id TEXT NOT NULL REFERENCES cases(id),
    author TEXT NOT NULL,
    text TEXT NOT NULL,
    photo TEXT,
    sent_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id TEXT NOT NULL REFERENCES cases(id),
    kind TEXT NOT NULL,
    role TEXT NOT NULL,
    at TEXT NOT NULL,
    detail TEXT NOT NULL,
    draft TEXT
  );
`;

const ADDED_COLUMNS = [
  ["cases", "shipment_stopped", "INTEGER NOT NULL DEFAULT 0"],
  ["cases", "refund_status", "TEXT NOT NULL DEFAULT 'pending'"],
  ["cases", "refund_reason", "TEXT"],
  ["cases", "reply_after_seq", "INTEGER NOT NULL DEFAULT 0"],
  ["cases", "merged_into", "TEXT"],
  ["messages", "risk_reviewed", "INTEGER NOT NULL DEFAULT 0"],
  ["messages", "risk_note", "TEXT"],
  ["cases", "revision", "INTEGER NOT NULL DEFAULT 0"],
  ["cases", "price_confirmed", "INTEGER NOT NULL DEFAULT 0"],
  ["cases", "analysis_since", "INTEGER NOT NULL DEFAULT 0"],
];

function migrate(db: DatabaseSync) {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(SCHEMA);
    const columns = (table: string) => db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
    for (const [table, column, type] of ADDED_COLUMNS) {
      if (columns(table).includes(column)) continue;
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
      if (column === "refund_status" && columns(table).includes("approved"))
        db.exec("UPDATE cases SET refund_status = 'approved' WHERE approved = 1");
      if (column === "price_confirmed") db.exec("UPDATE cases SET price_confirmed = 1 WHERE ref NOT LIKE 'N-%'");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const shared = globalThis as typeof globalThis & { claimsStore?: DatabaseSync };

function database(): DatabaseSync {
  if (shared.claimsStore) return shared.claimsStore;
  const path = process.env.DB_PATH || "data/app.db";
  const inMemory = path === ":memory:";
  if (!inMemory) mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  if (!inMemory) db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
  migrate(db);
  shared.claimsStore = db;
  return db;
}

const sql = (query: string) => database().prepare(query);

function transaction<T>(work: () => T): T {
  database().exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    database().exec("COMMIT");
    return result;
  } catch (error) {
    database().exec("ROLLBACK");
    throw error;
  }
}

const keyOf = (value: string | null) =>
  value?.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim() || null;

function findRow(id: string): CaseRow | undefined {
  const row = sql("SELECT * FROM cases WHERE id = ?").get(id) as CaseRow | undefined;
  return row?.merged_into ? findRow(row.merged_into) : row;
}

function requireRow(id: string): CaseRow {
  const row = findRow(id);
  if (!row) throw new Error("No existe el caso.");
  return row;
}

function parseFacts(json: string | null): Facts | null {
  return json ? (factsSchema.safeParse(JSON.parse(json)).data ?? null) : null;
}

const messagesWhere = (where: string, caseId: string): Message[] =>
  sql(`SELECT id, author, text, photo, sent_at AS sentAt FROM messages WHERE case_id = ? ${where} ORDER BY sent_at, seq`)
    .all(caseId)
    .map((message) => ({ ...message }) as Message);

const lastSeq = (caseId: string, author: Message["author"]) =>
  (
    sql("SELECT COALESCE(MAX(seq), 0) AS seq FROM messages WHERE case_id = ? AND author = ?").get(caseId, author) as {
      seq: number;
    }
  ).seq;

function findDuplicate(row: CaseRow): CaseRef | null {
  if (row.status === "resolved" || !row.product_key) return null;
  const match = sql(
    "SELECT id, ref, revision FROM cases WHERE status != 'resolved' AND customer_key = ? AND product_key = ? AND rowid < (SELECT rowid FROM cases WHERE id = ?) ORDER BY rowid LIMIT 1",
  ).get(row.customer_key, row.product_key, row.id);
  return match ? ({ ...match } as CaseRef) : null;
}

function analysisOf(row: CaseRow, facts: Facts | null): Analysis {
  if (row.facts && !facts) return "failed";
  const stuck = row.analysis === "pending" && Date.now() - row.analysis_since > ANALYSIS_TIMEOUT_MS;
  return stuck ? "failed" : row.analysis;
}

function toCase(row: CaseRow): Case {
  const facts = parseFacts(row.facts);
  const order = {
    product: row.product,
    price: row.price,
    priceConfirmed: row.price_confirmed === 1,
    deliveredAt: row.delivered_at,
  };
  const analysis = analysisOf(row, facts);
  let verdict = evaluate(facts, order, NOW);
  if (analysis === "failed" && facts && verdict.priority !== "risk") {
    const { replyBy } = evaluate(null, order, NOW);
    verdict = { ...verdict, priority: "due_today", reason: "Revisar a mano", replyBy };
  }
  const reviews = sql("SELECT id, risk_note AS note FROM messages WHERE case_id = ? AND risk_reviewed = 1").all(
    row.id,
  ) as { id: string; note: string | null }[];
  const awaiting = verdict.needsApproval && row.refund_status === "pending";
  return {
    id: row.id,
    ref: row.ref,
    revision: row.revision,
    riskReviews: Object.fromEntries(reviews.map(({ id, note }) => [id, note ?? "Falsa alarma"])),
    customer: row.customer,
    order,
    messages: messagesWhere("", row.id),
    analysis,
    facts,
    verdict,
    draft: row.draft,
    draftWarning: row.draft_warning,
    actionDone: row.action_done === 1,
    shipmentStopped: row.shipment_stopped === 1,
    shipmentMarkRequired: facts?.type === "cancellation" && verdict.shipment === "in_time",
    refundDecision: { status: row.refund_status, reason: row.refund_reason },
    replyOwed: lastSeq(row.id, "team") <= Math.max(lastSeq(row.id, "customer"), row.reply_after_seq),
    unreviewed: reviews.length ? messagesWhere("AND author = 'customer' AND risk_reviewed = 0", row.id) : null,
    duplicateOf: findDuplicate(row),
    status: row.status === "awaiting_approval" && !awaiting ? "open" : row.status,
  };
}

function record(caseId: string, kind: EventKind, role: CaseEvent["role"], detail = "", draft: string | null = null) {
  const at = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Argentina/Buenos_Aires",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date());
  sql("INSERT INTO events (case_id, kind, role, at, detail, draft) VALUES (?, ?, ?, ?, ?, ?)").run(
    caseId,
    kind,
    role,
    at,
    detail,
    draft,
  );
}

function voidDecision(caseId: string) {
  sql("UPDATE cases SET refund_status = 'pending', refund_reason = NULL, action_done = 0 WHERE id = ?").run(caseId);
}

function bump(caseId: string) {
  sql("UPDATE cases SET revision = revision + 1, draft = NULL, draft_warning = NULL WHERE id = ?").run(caseId);
}

const isStale = (row: CaseRow, caseId: string, revision?: number) =>
  revision !== undefined && (row.id !== caseId || row.revision !== revision);

function change<T>(caseId: string, revision: number | undefined, work: (current: Case, row: CaseRow) => T): T {
  return transaction(() => {
    const row = requireRow(caseId);
    if (row.status === "resolved") throw new Error(RESOLVED_ERROR);
    if (isStale(row, caseId, revision)) throw new Error(STALE_ERROR);
    return work(toCase(row), row);
  });
}

function insertMessage(caseId: string, message: Message) {
  sql("INSERT INTO messages (id, case_id, author, text, photo, sent_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    message.id,
    caseId,
    message.author,
    message.text,
    message.photo,
    message.sentAt,
  );
}

function writeOrder(caseId: string, order: Order) {
  sql("UPDATE cases SET product = ?, product_key = ?, price = ?, price_confirmed = ?, delivered_at = ? WHERE id = ?").run(
    order.product,
    keyOf(order.product),
    order.price,
    Number(order.priceConfirmed === true),
    order.deliveredAt,
    caseId,
  );
}

function writeFacts(row: CaseRow, facts: Facts, analysis: Analysis = "done") {
  const previous = parseFacts(row.facts);
  const json = JSON.stringify(facts);
  sql("UPDATE cases SET facts = ?, analysis = ? WHERE id = ?").run(json, analysis, row.id);
  if (previous?.type !== facts.type || previous.physicalRisk !== facts.physicalRisk) voidDecision(row.id);
  if (json !== row.facts || analysis !== row.analysis) bump(row.id);
}

const BLANK_FACTS = {
  physicalRisk: false,
  missingInfo: [],
  customerDeadline: null,
  purchaseDate: null,
  photoFindings: null,
  thirdPartyNames: [],
  batch: null,
  summary: "",
};

export async function addCustomerMessage(input: {
  caseId?: string;
  messageId?: string;
  customer: string;
  text: string;
  photo: string | null;
  order: Order;
  sentAt?: string;
  autoGroup?: boolean;
}): Promise<Case> {
  return transaction(() => {
    const repeated = input.messageId
      ? (sql("SELECT case_id FROM messages WHERE id = ?").get(input.messageId) as { case_id: string } | undefined)
      : undefined;
    if (repeated) return toCase(requireRow(repeated.case_id));

    const customerKey = keyOf(input.customer);
    const productKey = keyOf(input.order.product);
    let row: CaseRow | undefined;
    if (input.caseId) row = requireRow(input.caseId);
    else if (input.autoGroup)
      row = sql(
        "SELECT * FROM cases WHERE status != 'resolved' AND customer_key = ? AND product_key = ? AND ref NOT LIKE 'N-%' ORDER BY rowid LIMIT 1",
      ).get(customerKey, productKey) as CaseRow | undefined;

    let messageId = input.messageId;
    if (!row) {
      const id = randomUUID();
      if (!messageId) {
        const { total } = sql("SELECT COUNT(*) AS total FROM cases WHERE ref LIKE 'N-%'").get() as { total: number };
        messageId = `N-${String(total + 1).padStart(2, "0")}`;
      }
      sql("INSERT INTO cases (id, ref, customer, customer_key) VALUES (?, ?, ?, ?)").run(
        id,
        messageId,
        input.customer.trim(),
        customerKey ?? "",
      );
      row = requireRow(id);
    }

    if (!input.caseId) {
      writeOrder(row.id, {
        product: row.product ?? (input.order.product?.trim() || null),
        price: row.price ?? input.order.price,
        priceConfirmed: row.price === null ? input.order.priceConfirmed : row.price_confirmed === 1,
        deliveredAt: row.delivered_at ?? input.order.deliveredAt,
      });
    }
    insertMessage(row.id, {
      id: messageId ?? randomUUID(),
      author: "customer",
      text: input.text,
      photo: input.photo,
      sentAt: input.sentAt ?? NOW,
    });
    sql("UPDATE cases SET analysis = 'pending', analysis_since = ? WHERE id = ?").run(Date.now(), row.id);
    const { verdict, actionDone } = toCase(row);
    const refunded = verdict.isRefund && actionDone;
    if (!refunded) voidDecision(row.id);
    bump(row.id);
    if (row.status === "resolved") {
      sql("UPDATE cases SET status = 'open', shipment_stopped = shipment_stopped AND ? WHERE id = ?").run(Number(refunded), row.id);
      record(row.id, "reopened", "customer", "Nuevo mensaje del cliente");
    }
    return toCase(requireRow(row.id));
  });
}

export async function saveFacts(
  caseId: string,
  facts: Facts | null,
  revision?: number,
  riskSeen = false,
): Promise<boolean> {
  return transaction(() => {
    const row = requireRow(caseId);
    if (row.status === "resolved" || isStale(row, caseId, revision)) return false;
    const known = parseFacts(row.facts);
    if (!facts) {
      if (riskSeen && known) writeFacts(row, { ...known, physicalRisk: true }, "failed");
      else sql("UPDATE cases SET analysis = 'failed' WHERE id = ?").run(row.id);
      return true;
    }
    const parsed = factsSchema.parse(facts);
    writeFacts(row, { ...parsed, physicalRisk: parsed.physicalRisk || (known?.physicalRisk ?? false) });
    return true;
  });
}

export async function restartAnalysis(caseId: string, revision?: number): Promise<void> {
  change(caseId, revision, (current) => {
    sql("UPDATE cases SET analysis = 'pending', analysis_since = ? WHERE id = ?").run(Date.now(), current.id);
  });
}

const ORDER_LABELS = { product: "Producto", price: "Precio", deliveredAt: "Entrega" };

export async function saveCase(
  caseId: string,
  input: { type?: Facts["type"]; risk?: boolean; order?: Order },
  role: Role = "agent",
  revision?: number,
): Promise<boolean> {
  return change(caseId, revision, (current, row) => {
    let changed = false;
    const { type, risk, order } = input;
    if (type && (type !== current.facts?.type || current.analysis === "failed")) {
      const physicalRisk = current.facts?.physicalRisk ?? false;
      if (current.analysis !== "done" && !physicalRisk && risk === undefined)
        throw new Error("Respondé si hay riesgo físico.");
      writeFacts(row, factsSchema.parse({ ...BLANK_FACTS, ...current.facts, type, physicalRisk: physicalRisk || !!risk }));
      if (current.facts && current.facts.type !== type)
        sql("UPDATE cases SET reply_after_seq = (SELECT COALESCE(MAX(seq), 0) FROM messages) WHERE id = ?").run(row.id);
      const from = current.facts ? TYPE_LABELS[current.facts.type] : "Sin clasificar";
      const answer = risk === undefined ? "" : `. Riesgo físico: ${risk ? "sí" : "no"}`;
      record(row.id, "type_changed", role, `${from} → ${TYPE_LABELS[type]}${answer}`);
      changed = true;
    }
    if (order) {
      const changes = (Object.keys(ORDER_LABELS) as (keyof typeof ORDER_LABELS)[]).filter(
        (key) => current.order[key] !== order[key],
      );
      if (changes.length) {
        const priceConfirmed = changes.includes("price") || current.order.priceConfirmed;
        writeOrder(row.id, { ...order, priceConfirmed });
        voidDecision(row.id);
        bump(row.id);
        const detail = changes.map(
          (key) => `${ORDER_LABELS[key]}: ${current.order[key] ?? "sin dato"} → ${order[key] ?? "sin dato"}`,
        );
        record(row.id, "order_edited", role, detail.join(". "));
        changed = true;
      }
    }
    return changed;
  });
}

export async function setType(caseId: string, type: Facts["type"], role: Role = "agent", risk?: boolean): Promise<void> {
  await saveCase(caseId, { type, risk }, role);
}

export async function updateOrder(caseId: string, order: Order, role: Role = "agent"): Promise<void> {
  await saveCase(caseId, { order }, role);
}

export async function confirmPrice(caseId: string, role: Role = "agent", revision?: number): Promise<void> {
  change(caseId, revision, ({ id, order }) => {
    if (order.price === null) throw new Error("El caso no tiene un precio para confirmar.");
    if (order.priceConfirmed) return;
    sql("UPDATE cases SET price_confirmed = 1 WHERE id = ?").run(id);
    bump(id);
    record(id, "price_confirmed", role, reviewed(order));
  });
}

const reviewed = ({ price, product }: Order) =>
  `${price === null ? "Precio sin dato" : formatMoney(price)} · ${product ?? "Producto sin indicar"}`;

export async function saveDraft(
  caseId: string,
  draft: string | null,
  warning: string | null,
  revision?: number,
): Promise<void> {
  transaction(() => {
    const row = requireRow(caseId);
    if (row.status === "resolved" || isStale(row, caseId, revision)) return;
    sql("UPDATE cases SET draft = ?, draft_warning = ? WHERE id = ?").run(draft, warning, row.id);
  });
}

export async function sendReply(
  caseId: string,
  text: string,
  role: Role = "agent",
  { revision, namesConfirmed = false }: { revision?: number; namesConfirmed?: boolean } = {},
): Promise<void> {
  const reply = text.trim();
  if (!reply) throw new Error("La respuesta no puede estar vacía.");
  change(caseId, revision, ({ id, customer, facts, draft }) => {
    const names = namesThirdParty(reply, customer, facts?.thirdPartyNames ?? []);
    if (names && !namesConfirmed) throw new Error(THIRD_PARTY_ERROR);
    insertMessage(id, { id: randomUUID(), author: "team", text: reply, photo: null, sentAt: NOW });
    record(id, "reply_sent", role, reply, draft);
    if (names) record(id, "name_confirmed", role, "Se envió una respuesta que nombra a otra persona, con confirmación.");
    bump(id);
  });
}

export async function setActionDone(
  caseId: string,
  done: boolean,
  role: Role = "agent",
  revision?: number,
): Promise<void> {
  change(caseId, revision, (current) => {
    if (done && current.verdict.needsApproval && current.refundDecision.status !== "approved")
      throw new Error("No se puede marcar la devolución sin aprobación.");
    if (done === current.actionDone) return;
    sql("UPDATE cases SET action_done = ? WHERE id = ?").run(Number(done), current.id);
    const label = current.verdict.isRefund ? "Devolución hecha" : "Acción realizada";
    record(current.id, "action_marked", role, done ? label : `Desmarcado: ${label}`);
  });
}

export async function setShipmentStopped(
  caseId: string,
  stopped: boolean,
  role: Role = "agent",
  revision?: number,
): Promise<void> {
  change(caseId, revision, (current) => {
    if (stopped === current.shipmentStopped) return;
    sql("UPDATE cases SET shipment_stopped = ? WHERE id = ?").run(Number(stopped), current.id);
    record(current.id, "shipment_marked", role, stopped ? "Envío frenado" : "Desmarcado: Envío frenado");
  });
}

function requireRefund({ verdict }: Case) {
  if (!verdict.needsApproval) throw new Error("Este caso no necesita aprobación.");
}

export async function requestApproval(caseId: string, role: Role = "agent", revision?: number): Promise<void> {
  change(caseId, revision, (current) => {
    requireRefund(current);
    if (current.refundDecision.status !== "pending" || current.status === "awaiting_approval") return;
    sql("UPDATE cases SET status = 'awaiting_approval' WHERE id = ?").run(current.id);
    record(current.id, "approval_requested", role, current.verdict.approvalReason ?? "");
  });
}

function decide(caseId: string, role: Role, decision: RefundDecision, revision?: number) {
  if (role !== "manager") throw new Error("Solo la persona encargada puede aprobar o rechazar.");
  change(caseId, revision, (current) => {
    requireRefund(current);
    const { status, reason } = decision;
    if (status === "rejected" && current.actionDone) throw new Error("La devolución ya figura como hecha.");
    if (current.refundDecision.status === status) return;
    sql(
      "UPDATE cases SET refund_status = ?, refund_reason = ?, status = 'open', reply_after_seq = (SELECT COALESCE(MAX(seq), 0) FROM messages) WHERE id = ?",
    ).run(status, reason, current.id);
    bump(current.id);
    if (status === "approved") record(current.id, "approved", role, reviewed(current.order));
    else record(current.id, "rejected", role, reason ?? "");
  });
}

export async function approve(caseId: string, role: Role, revision?: number): Promise<void> {
  decide(caseId, role, { status: "approved", reason: null }, revision);
}

export async function reject(caseId: string, role: Role, reason: string, revision?: number): Promise<void> {
  if (role === "manager" && !reason.trim()) throw new Error("Escribí el motivo del rechazo.");
  decide(caseId, role, { status: "rejected", reason: reason.trim() }, revision);
}

export async function dismissRisk(caseId: string, role: Role, reason: string, revision?: number): Promise<void> {
  if (!reason.trim()) throw new Error("Escribí el motivo.");
  change(caseId, revision, ({ id, facts, analysis }) => {
    if (!facts?.physicalRisk) throw new Error("El caso no tiene riesgo físico marcado.");
    if (analysis === "pending") throw new Error("Todavía estamos leyendo el último mensaje. Esperá un momento.");
    sql("UPDATE cases SET facts = ? WHERE id = ?").run(JSON.stringify({ ...facts, physicalRisk: false }), id);
    sql("UPDATE messages SET risk_reviewed = 1, risk_note = ? WHERE case_id = ? AND risk_reviewed = 0").run(
      reason.trim(),
      id,
    );
    voidDecision(id);
    bump(id);
    record(id, "risk_dismissed", role, reason.trim());
  });
}

export async function raiseRisk(caseId: string, role: Role, reason: string, revision?: number): Promise<void> {
  if (!reason.trim()) throw new Error("Escribí el motivo.");
  change(caseId, revision, ({ facts, analysis }, row) => {
    if (facts?.physicalRisk) throw new Error("El caso ya tiene riesgo físico marcado.");
    const next = factsSchema.parse({ type: "unclear", ...BLANK_FACTS, ...facts, physicalRisk: true });
    writeFacts(row, next, analysis);
    record(row.id, "risk_raised", role, reason.trim());
  });
}

export async function mergeCases(
  sourceId: string,
  targetId: string,
  role: Role = "agent",
  seen?: { source: number; target: number },
): Promise<void> {
  transaction(() => {
    const source = sql("SELECT rowid, * FROM cases WHERE id = ?").get(sourceId) as
      | (CaseRow & { rowid: number })
      | undefined;
    const target = sql("SELECT rowid, * FROM cases WHERE id = ?").get(targetId) as
      | (CaseRow & { rowid: number })
      | undefined;
    if (!source || !target) throw new Error("No existe el caso.");
    if (source.id === target.id) throw new Error("No se puede unir un caso consigo mismo.");
    if (source.merged_into || target.merged_into) throw new Error("El caso ya fue unido.");
    if (source.status === "resolved" || target.status === "resolved") throw new Error(RESOLVED_ERROR);
    if (seen && (source.revision !== seen.source || target.revision !== seen.target)) throw new Error(STALE_ERROR);
    if (source.customer_key !== target.customer_key) throw new Error("Solo se unen casos con el mismo nombre.");
    if (!source.product_key || source.product_key !== target.product_key)
      throw new Error("Solo se unen casos del mismo producto.");
    if (source.price !== null && target.price !== null && source.price !== target.price)
      throw new Error("Los dos casos tienen precios distintos. Corregí los datos antes de unirlos.");
    if (source.delivered_at && target.delivered_at && source.delivered_at !== target.delivered_at)
      throw new Error("Los dos casos tienen fechas de entrega distintas. Corregí los datos antes de unirlos.");
    if (source.rowid < target.rowid) throw new Error("Se une siempre al caso más antiguo.");

    sql("UPDATE messages SET case_id = ? WHERE case_id = ?").run(target.id, source.id);
    sql("UPDATE events SET case_id = ? WHERE case_id = ?").run(target.id, source.id);
    sql("UPDATE cases SET status = 'resolved', merged_into = ? WHERE id = ?").run(target.id, source.id);
    writeOrder(target.id, {
      product: target.product,
      price: target.price ?? source.price,
      priceConfirmed: [target, source].some((side) => side.price !== null && side.price_confirmed === 1),
      deliveredAt: target.delivered_at ?? source.delivered_at,
    });
    const sourceFacts = parseFacts(source.facts);
    const facts = parseFacts(target.facts) ?? sourceFacts;
    if (facts)
      writeFacts(requireRow(target.id), {
        ...facts,
        physicalRisk: facts.physicalRisk || (sourceFacts?.physicalRisk ?? false),
      });
    sql(
      "UPDATE cases SET analysis = 'pending', analysis_since = ?, status = 'open', shipment_stopped = MAX(shipment_stopped, ?), reply_after_seq = (SELECT COALESCE(MAX(seq), 0) FROM messages) WHERE id = ?",
    ).run(Date.now(), source.shipment_stopped, target.id);
    voidDecision(target.id);
    bump(target.id);
    record(target.id, "merged", role, `Se unió ${source.ref}`);
  });
}

export async function listEvents(caseId: string): Promise<CaseEvent[]> {
  return sql("SELECT kind, role, at, detail, draft FROM events WHERE case_id = ? ORDER BY seq")
    .all(requireRow(caseId).id)
    .map((event) => ({ ...event }) as CaseEvent);
}

export async function closeCase(
  caseId: string,
  role: Role = "agent",
  revision?: number,
): Promise<{ ok: true } | { ok: false; missing: string[] }> {
  return transaction(() => {
    const row = requireRow(caseId);
    const current = toCase(row);
    if (current.status === "resolved") return { ok: true };
    if (isStale(row, caseId, revision)) throw new Error(STALE_ERROR);

    const { needsApproval, isRefund } = current.verdict;
    const decision = needsApproval ? current.refundDecision.status : null;
    const rejected = decision === "rejected";
    const missing: string[] = [];
    if (current.analysis === "pending") missing.push("Todavía estamos leyendo el último mensaje");
    else if (!current.facts || current.analysis === "failed") missing.push("Clasificar el caso");
    if (current.replyOwed)
      missing.push(decision && decision !== "pending" ? "Avisarle al cliente la decisión" : "Responder el último mensaje");
    if (!rejected && current.shipmentMarkRequired && !current.shipmentStopped)
      missing.push("Marcar el envío como frenado");
    if (!rejected && decision !== "pending" && !current.actionDone)
      missing.push(isRefund ? "Marcar la devolución como hecha" : "Marcar la acción como hecha");
    const onlyApproval = decision === "pending" && missing.length === 0;
    if (decision === "pending") missing.push("Falta la decisión de la persona encargada");

    if (missing.length === 0) {
      sql("UPDATE cases SET status = 'resolved' WHERE id = ?").run(current.id);
      record(current.id, "closed", role);
      return { ok: true };
    }
    if (onlyApproval && current.status !== "awaiting_approval") {
      sql("UPDATE cases SET status = 'awaiting_approval' WHERE id = ?").run(current.id);
      record(current.id, "approval_requested", role, current.verdict.approvalReason ?? "");
    }
    return { ok: false, missing };
  });
}

export async function getCase(id: string): Promise<Case | null> {
  const row = findRow(id);
  return row ? toCase(row) : null;
}

export async function listCases(): Promise<Case[]> {
  const sortable = (c: Case) => ({
    verdict: c.verdict,
    type: c.facts?.type ?? null,
    firstReceivedAt: c.messages.map((message) => message.sentAt).sort()[0],
  });
  return (sql("SELECT * FROM cases WHERE merged_into IS NULL ORDER BY rowid").all() as CaseRow[])
    .map(toCase)
    .sort(
      (a, b) =>
        Number(a.status === "resolved") - Number(b.status === "resolved") || compareCases(sortable(a), sortable(b)),
    );
}

export async function hasPhoto(name: string): Promise<boolean> {
  return sql("SELECT 1 FROM messages WHERE photo = ?").get(name) !== undefined;
}

export async function resetAll(): Promise<string[]> {
  return transaction(() => {
    const photos = sql("SELECT photo FROM messages WHERE photo IS NOT NULL")
      .all()
      .map((message) => message.photo as string);
    database().exec("DELETE FROM events; DELETE FROM messages; DELETE FROM cases;");
    return photos;
  });
}
