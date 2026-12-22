import { reconciliationQueue, referenceData } from "@/lib/queries";
import { formatUsd } from "@/lib/money";
import { getViewer } from "@/lib/session";
import { FeedTools, ReconActions } from "@/components/ReconActions";

export const dynamic = "force-dynamic";

export default async function ReconciliationPage() {
  const viewer = await getViewer();
  if (!viewer.verified) {
    return <div className="panel"><h1>Sign in required</h1></div>;
  }
  const [items, refs] = await Promise.all([reconciliationQueue(), referenceData()]);
  const open = items.filter((item) => item.status === "unmatched" || item.status === "flagged").length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Reconciliation</h1>
          <p className="lede">Matched card and bank activity sits beside items that still need a category, receipt, or reversal.</p>
        </div>
        <span className={`badge ${open ? "badge-warn" : "badge-ok"}`}>{open} open</span>
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <h2>Bank feeds</h2>
        <p className="lede">Upload a CSV statement or sync Plaid. Duplicate rows are ignored by idempotency key.</p>
        <FeedTools />
      </div>

      <div className="stack">
        {items.map((item) => (
          <section className="panel" key={item.id}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div>
                <strong>{item.merchant_name}</strong>
                <div className="muted">
                  {item.source} · {new Date(item.occurred_at).toLocaleDateString("en-US", { timeZone: "America/New_York" })} · {item.direction}
                </div>
              </div>
              <div className="row">
                <strong>{formatUsd(item.amount_cents)}</strong>
                <span className={`badge ${item.status === "matched" || item.status === "approved" ? "badge-ok" : item.status === "reversed" ? "badge-neutral" : "badge-warn"}`}>
                  {item.status}
                </span>
              </div>
            </div>
            <div className="muted" style={{ margin: "8px 0" }}>
              {[item.bot_name, item.project_name, item.tax_name].filter(Boolean).join(" · ") || "Uncategorized"}
              {item.flags.length ? ` · ${item.flags.join(", ")}` : ""}
              {item.receipt_attached ? " · receipt on file" : " · no receipt"}
            </div>
            {(item.status === "unmatched" || item.status === "flagged") && (
              <ReconActions
                itemId={item.id}
                bots={refs.bots}
                projects={refs.projects}
                taxes={refs.taxes}
                current={{ botId: item.bot_id, projectId: item.project_id, taxCategoryId: item.tax_category_id }}
              />
            )}
          </section>
        ))}
      </div>
    </>
  );
}
