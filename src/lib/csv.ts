import { parseUsdToCents } from "./money";

export type BankCsvRow = {
  postedOn: string;
  description: string;
  amountCents: number;
  externalId: string;
};

export function parseBankCsv(text: string): BankCsvRow[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) throw new Error("CSV needs a header row and at least one transaction");
  const header = splitCsvLine(lines[0]).map((cell) => cell.trim().toLowerCase());
  const dateIdx = header.findIndex((cell) => ["date", "posted_on", "posted"].includes(cell));
  const descIdx = header.findIndex((cell) => ["description", "memo", "name", "merchant"].includes(cell));
  const amountIdx = header.findIndex((cell) => ["amount", "amount_usd"].includes(cell));
  const idIdx = header.findIndex((cell) => ["id", "external_id", "transaction_id"].includes(cell));
  if (dateIdx < 0 || descIdx < 0 || amountIdx < 0) {
    throw new Error("CSV must include date, description, and amount columns");
  }

  return lines.slice(1).map((line, index) => {
    const cells = splitCsvLine(line);
    const postedOn = normalizeDate(cells[dateIdx] ?? "");
    const description = (cells[descIdx] ?? "").trim();
    const amountCents = parseUsdToCents(cells[amountIdx] ?? "");
    const externalId = (idIdx >= 0 ? cells[idIdx] : "")?.trim() || `csv:${postedOn}:${description}:${amountCents}:${index}`;
    if (!description) throw new Error(`Row ${index + 2} is missing a description`);
    return { postedOn, description, amountCents, externalId };
  });
}

export function toCsv(rows: Record<string, string | number | null | undefined>[]): string {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]);
  const escape = (value: string | number | null | undefined) => {
    const text = value == null ? "" : String(value);
    if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  };
  return [headers.join(","), ...rows.map((row) => headers.map((header) => escape(row[header])).join(","))].join("\n");
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

function normalizeDate(value: string): string {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid date: ${value}`);
  return parsed.toISOString().slice(0, 10);
}
