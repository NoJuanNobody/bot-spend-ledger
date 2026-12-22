import { newId, sql, sqlUnseeded } from "./db";

export async function recordActivity(
  input: {
    kind: string;
    title: string;
    detail: string;
    severity: "info" | "warning" | "decline" | "success";
    cardId?: string | null;
    createdAt?: Date | string;
  },
  opts?: { unseeded?: boolean },
): Promise<void> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  await run(
    `insert into activity_events (id, kind, title, detail, severity, card_id, created_at)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      newId("act"),
      input.kind,
      input.title,
      input.detail,
      input.severity,
      input.cardId ?? null,
      input.createdAt ? new Date(input.createdAt).toISOString() : new Date().toISOString(),
    ],
  );
}
