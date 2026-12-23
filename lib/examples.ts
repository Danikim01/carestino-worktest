import { readFile } from "node:fs/promises";

const CSV_PATH = "data/mensajes.csv";

export type Example = {
  id: string;
  sentAt: string;
  customer: string;
  product: string | null;
  price: number | null;
  deliveredAt: string | null;
  text: string;
  photo: string | null;
};

export function parseCsv(source: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (source[i + 1] === '"') field += source[++i];
      else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      rows.push([...row, field]);
      row = [];
      field = "";
    } else if (char !== "\r") field += char;
  }
  if (field || row.length) rows.push([...row, field]);
  const [header = [], ...body] = rows;
  return body.map((values) => Object.fromEntries(header.map((name, i) => [name, values[i] ?? ""])));
}

export async function readExamples(): Promise<Example[]> {
  return parseCsv(await readFile(CSV_PATH, "utf8")).map((row) => ({
    id: row.id,
    sentAt: row.recibido,
    customer: row.cliente,
    product: row.producto || null,
    price: row.precio ? Number(row.precio) : null,
    deliveredAt: row.entrega || null,
    text: row.mensaje,
    photo: row.foto ? row.foto.slice(row.foto.lastIndexOf("/") + 1) : null,
  }));
}
