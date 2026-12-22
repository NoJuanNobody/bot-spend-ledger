import { createHash, randomBytes } from "node:crypto";
import { newId, sql } from "./db";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createBotToken(botId: string, label: string): Promise<{ id: string; token: string; prefix: string }> {
  const token = `bl_${randomBytes(24).toString("hex")}`;
  const prefix = token.slice(0, 10);
  const id = newId("tok");
  await sql(
    `insert into bot_api_tokens (id, bot_id, label, token_prefix, token_hash)
     values ($1, $2, $3, $4, $5)`,
    [id, botId, label, prefix, hashToken(token)],
  );
  return { id, token, prefix };
}

export async function revokeBotToken(tokenId: string): Promise<void> {
  await sql("update bot_api_tokens set revoked_at = now() where id = $1 and revoked_at is null", [tokenId]);
}

export async function authenticateBotToken(header: string | null): Promise<{ botId: string; tokenId: string } | null> {
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  if (!token) return null;
  const rows = await sql<{ id: string; bot_id: string }>(
    `select id, bot_id from bot_api_tokens
      where token_hash = $1 and revoked_at is null`,
    [hashToken(token)],
  );
  if (!rows[0]) return null;
  await sql("update bot_api_tokens set last_used_at = now() where id = $1", [rows[0].id]);
  return { botId: rows[0].bot_id, tokenId: rows[0].id };
}
