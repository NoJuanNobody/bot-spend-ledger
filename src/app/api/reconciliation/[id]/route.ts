import { requireSignedIn, json } from "@/lib/http";
import { approveReconItem, categorizeReconItem, reverseReconItem } from "@/lib/ingest";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireSignedIn(request);
  if (denied) return denied;
  const { id } = await context.params;
  const body = (await request.json()) as {
    action?: "approve" | "categorize" | "reverse";
    botId?: string | null;
    projectId?: string | null;
    taxCategoryId?: string | null;
    reason?: string;
  };

  try {
    if (body.action === "approve") {
      await approveReconItem(id);
      return json({ ok: true });
    }
    if (body.action === "categorize") {
      const result = await categorizeReconItem(id, {
        botId: body.botId ?? null,
        projectId: body.projectId ?? null,
        taxCategoryId: body.taxCategoryId ?? null,
      });
      return json({ ok: true, ...result });
    }
    if (body.action === "reverse") {
      const result = await reverseReconItem(id, body.reason ?? "Reversed from reconciliation queue");
      return json({ ok: true, ...result });
    }
    return json({ error: "action must be approve, categorize, or reverse" }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Reconciliation action failed";
    return json({ error: message }, 400);
  }
}
