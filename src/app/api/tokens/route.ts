import { requireSignedIn, json } from "@/lib/http";
import { createBotToken, revokeBotToken } from "@/lib/tokens";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = await requireSignedIn(request);
  if (denied) return denied;
  const body = (await request.json()) as { botId?: string; label?: string; revokeId?: string };
  if (body.revokeId) {
    await revokeBotToken(body.revokeId);
    return json({ ok: true });
  }
  if (!body.botId || !body.label?.trim()) return json({ error: "botId and label are required" }, 400);
  const bots = await sql<{ id: string }>("select id from bots where id = $1", [body.botId]);
  if (!bots[0]) return json({ error: "Bot not found" }, 404);
  const created = await createBotToken(body.botId, body.label.trim());
  return json({
    id: created.id,
    prefix: created.prefix,
    token: created.token,
    message: "Copy this token now. It is stored only as a hash and will not be shown again.",
  });
}
