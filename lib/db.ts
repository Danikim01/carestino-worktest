import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NOW, factsSchema } from "./domain.ts";
import type { Facts, Order, Verdict } from "./domain.ts";
import { compareCases, evaluate } from "./rules.ts";

export type Message = { id: string; author: "customer" | "team"; text: string; photo: string | null; sentAt: string };
export type Role = "agent" | "manager";
export type CaseStatus = "open" | "awaiting_approval" | "resolved";
export type Analysis = "pending" | "done" | "failed";
export type Case = {
  id: string;
  ref: string;
  customer: string;
  order: Order;
  messages: Message[];
  analysis: Analysis;
  facts: Facts | null;
  verdict: Verdict;
  draft: string | null;
  draftWarning: string | null;
  actionDone: boolean;
  approved: boolean;
  status: CaseStatus;
};

type CaseRow = {
  id: string;
  ref: string;
  customer: string;
  product: string | null;
  price: number | null;
  delivered_at: string | null;
  analysis: Analysis;
  facts: string | null;
  draft: string | null;
  draft_warning: string | null;
  action_done: number;
  approved: number;
  status: CaseStatus;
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
    approved INTEGER NOT NULL DEFAULT 0,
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
`;

const shared = globalThis as typeof globalThis & { claimsDb?: DatabaseSync };

function database(): DatabaseSync {
  if (shared.claimsDb) return shared.claimsDb;
  const path = process.env.DB_PATH || "data/app.db";
  const inMemory = path === ":memory:";
  if (!inMemory) mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  if (!inMemory) db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  shared.claimsDb = db;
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
  return sql("SELECT * FROM cases WHERE id = ?").get(id) as CaseRow | undefined;
}

function requireRow(id: string): CaseRow {
  const row = findRow(id);
  if (!row) throw new Error("No existe el caso.");
  return row;
}

function parseFacts(json: string | null): Facts | null {
  return json ? (factsSchema.safeParse(JSON.parse(json)).data ?? null) : null;
}

function toCase(row: CaseRow): Case {
  const messages = sql(
    "SELECT id, author, text, photo, sent_at AS sentAt FROM messages WHERE case_id = ? ORDER BY seq",
  )
    .all(row.id)
    .map((message) => ({ ...message }) as Message);
  const facts = parseFacts(row.facts);
  const order = { product: row.product, price: row.price, deliveredAt: row.delivered_at };
  const analysis = row.facts && !facts ? "failed" : row.analysis;
  let verdict = evaluate(facts, order, NOW);
  if (analysis === "failed" && facts && verdict.priority !== "risk") {
    const { replyBy } = evaluate(null, order, NOW);
    verdict = { ...verdict, priority: "due_today", reason: "Revisar a mano", replyBy };
  }
  return {
    id: row.id,
    ref: row.ref,
    customer: row.customer,
    order,
    messages,
    analysis,
    facts,
    verdict,
    draft: row.draft,
    draftWarning: row.draft_warning,
    actionDone: row.action_done === 1,
    approved: row.approved === 1,
    status: row.status === "awaiting_approval" && !verdict.needsApproval ? "open" : row.status,
  };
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

function writeOrder(row: CaseRow, order: Order) {
  sql(
    "UPDATE cases SET product = ?, product_key = ?, price = ?, delivered_at = ?, approved = CASE WHEN price IS ? THEN approved ELSE 0 END WHERE id = ?",
  ).run(order.product, keyOf(order.product), order.price, order.deliveredAt, order.price, row.id);
}

function writeFacts(row: CaseRow, facts: Facts) {
  const sameType = parseFacts(row.facts)?.type === facts.type;
  sql("UPDATE cases SET facts = ?, analysis = 'done', approved = ? WHERE id = ?").run(
    JSON.stringify(facts),
    sameType ? row.approved : 0,
    row.id,
  );
}

export async function addCustomerMessage(input: {
  caseId?: string;
  messageId?: string;
  customer: string;
  text: string;
  photo: string | null;
  order: Order;
  sentAt?: string;
}): Promise<Case> {
  return transaction(() => {
    const repeated = input.messageId
      ? (sql("SELECT case_id FROM messages WHERE id = ?").get(input.messageId) as { case_id: string } | undefined)
      : undefined;
    if (repeated) return toCase(requireRow(repeated.case_id));

    const customerKey = keyOf(input.customer);
    const productKey = keyOf(input.order.product);
    let row = input.caseId
      ? requireRow(input.caseId)
      : (sql(
          "SELECT * FROM cases WHERE status != 'resolved' AND customer_key = ? AND product_key = ? ORDER BY rowid LIMIT 1",
        ).get(customerKey, productKey) as CaseRow | undefined);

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

    writeOrder(row, {
      product: row.product ?? (input.order.product?.trim() || null),
      price: row.price ?? input.order.price,
      deliveredAt: row.delivered_at ?? input.order.deliveredAt,
    });
    insertMessage(row.id, {
      id: messageId ?? randomUUID(),
      author: "customer",
      text: input.text,
      photo: input.photo,
      sentAt: input.sentAt ?? NOW,
    });
    sql("UPDATE cases SET analysis = 'pending', draft = NULL, draft_warning = NULL WHERE id = ?").run(row.id);
    sql("UPDATE cases SET status = 'open', action_done = 0, approved = 0 WHERE id = ? AND status = 'resolved'").run(
      row.id,
    );
    return toCase(requireRow(row.id));
  });
}

export async function saveFacts(caseId: string, facts: Facts | null): Promise<void> {
  const row = requireRow(caseId);
  if (!facts) {
    sql("UPDATE cases SET analysis = 'failed' WHERE id = ?").run(caseId);
    return;
  }
  const parsed = factsSchema.parse(facts);
  const knownRisk = parseFacts(row.facts)?.physicalRisk ?? false;
  writeFacts(row, { ...parsed, physicalRisk: parsed.physicalRisk || knownRisk });
}

export async function setType(caseId: string, type: Facts["type"]): Promise<void> {
  transaction(() => {
    const row = requireRow(caseId);
    const current = parseFacts(row.facts) ?? {
      physicalRisk: false,
      missingInfo: [],
      customerDeadline: null,
      purchaseDate: null,
      photoFindings: null,
      thirdPartyNames: [],
      batch: null,
      summary: "",
    };
    writeFacts(row, factsSchema.parse({ ...current, type }));
    sql("UPDATE cases SET draft = NULL, draft_warning = NULL WHERE id = ?").run(caseId);
  });
}

export async function updateOrder(caseId: string, order: Order): Promise<void> {
  writeOrder(requireRow(caseId), order);
}

export async function saveDraft(caseId: string, draft: string | null, warning: string | null): Promise<void> {
  requireRow(caseId);
  sql("UPDATE cases SET draft = ?, draft_warning = ? WHERE id = ?").run(draft, warning, caseId);
}

export async function sendReply(caseId: string, text: string): Promise<void> {
  if (!text.trim()) throw new Error("La respuesta no puede estar vacía.");
  requireRow(caseId);
  insertMessage(caseId, { id: randomUUID(), author: "team", text: text.trim(), photo: null, sentAt: NOW });
}

export async function setActionDone(caseId: string, done: boolean): Promise<void> {
  requireRow(caseId);
  sql("UPDATE cases SET action_done = ? WHERE id = ?").run(Number(done), caseId);
}

export async function approve(caseId: string, role: Role): Promise<void> {
  if (role !== "manager") throw new Error("Solo la persona encargada puede aprobar.");
  requireRow(caseId);
  sql(
    "UPDATE cases SET approved = 1, status = CASE status WHEN 'awaiting_approval' THEN 'open' ELSE status END WHERE id = ?",
  ).run(caseId);
}

export async function closeCase(caseId: string): Promise<{ ok: true } | { ok: false; missing: string[] }> {
  return transaction(() => {
    const current = toCase(requireRow(caseId));
    if (current.status === "resolved") return { ok: true };

    const missing: string[] = [];
    if (!current.facts) missing.push("Clasificar el caso");
    if (current.messages.at(-1)?.author !== "team") missing.push("Responder el último mensaje");
    if (!current.actionDone) missing.push("Marcar la acción como hecha");
    const needsApproval = current.verdict.needsApproval && !current.approved;
    const onlyApproval = needsApproval && missing.length === 0;
    if (needsApproval) missing.push("Falta la aprobación del encargado");

    const status = missing.length === 0 ? "resolved" : onlyApproval ? "awaiting_approval" : null;
    if (status) sql("UPDATE cases SET status = ? WHERE id = ?").run(status, caseId);
    return missing.length === 0 ? { ok: true } : { ok: false, missing };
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
  return (sql("SELECT * FROM cases ORDER BY rowid").all() as CaseRow[])
    .map(toCase)
    .sort(
      (a, b) =>
        Number(a.status === "resolved") - Number(b.status === "resolved") || compareCases(sortable(a), sortable(b)),
    );
}

export async function resetAll(): Promise<void> {
  transaction(() => database().exec("DELETE FROM messages; DELETE FROM cases;"));
}
