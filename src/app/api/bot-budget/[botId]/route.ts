import { authenticateBotToken } from "@/lib/tokens";
import { botBudget } from "@/lib/spend";
import { sql } from "@/lib/db";
import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ botId: string }> }) {
  const { botId } = await context.params;
  const auth = await authenticateBotToken(request.headers.get("authorization"));
  if (!auth) return json({ error: "A valid bot budget token is required" }, 401);

  const bots = await sql<{ id: string; slug: string }>("select id, slug from bots where id = $1 or slug = $1", [botId]);
  const bot = bots[0];
  if (!bot) return json({ error: "Bot not found" }, 404);
  if (auth.botId !== bot.id) return json({ error: "Token is not authorized for this bot" }, 403);

  const budget = await botBudget(bot.id);
  return json(budget);
}
