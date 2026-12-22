import { dashboardData } from "@/lib/queries";
import { formatUsd } from "@/lib/money";
import { getViewer } from "@/lib/session";
import { RevenueSpendChart, NamedBarChart } from "@/components/DashboardCharts";
import { CardControls } from "@/components/CardControls";
import { stripeConfigured } from "@/lib/stripe";
import { plaidConfigured } from "@/lib/plaid";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const viewer = await getViewer();
  if (!viewer.verified) {
    return <SignedOut />;
  }
  const data = await dashboardData();
  const live = stripeConfigured() || plaidConfigured();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p className="lede">Cash, bot spend, and open books for Alejandro Londono. Figures come from the double-entry ledger.</p>
        </div>
        <span className={`badge ${data.balanced ? "badge-ok" : "badge-bad"}`}>
          {data.balanced ? "Trial balance holds" : "Trial balance out"}
        </span>
      </div>

      {!live && (
        <div className="sample-banner">
          Sample books are loaded. Live Stripe and Plaid keys are optional; until they are added, swipes and bank sync run against this ledger.
        </div>
      )}

      <section className="grid-kpi">
        <Kpi label="Cash balance" value={formatUsd(data.cashCents)} />
        <Kpi label="MTD revenue" value={formatUsd(data.mtdRevenueCents)} />
        <Kpi label="MTD bot spend" value={formatUsd(data.mtdSpendCents)} />
        <Kpi label={data.netCents >= 0 ? "MTD profit" : "MTD burn"} value={formatUsd(data.netCents)} />
        <Kpi label="Unreconciled" value={String(data.unreconciledCount)} />
      </section>

      <section className="charts">
        <div className="panel">
          <h2>Revenue vs spend</h2>
          <RevenueSpendChart data={data.series} />
        </div>
        <div className="panel">
          <h2>Burn by bot</h2>
          <NamedBarChart data={data.burnByBot} color="#9a4d28" />
        </div>
      </section>

      <section className="charts">
        <div className="panel">
          <h2>Spend by project</h2>
          <NamedBarChart data={data.spendByProject} color="#1f6a45" />
        </div>
        <div className="panel">
          <h2>Spend by tax category</h2>
          <NamedBarChart data={data.spendByTax} color="#8a6a22" />
        </div>
      </section>

      <section className="split">
        <div className="panel">
          <h2>Anomaly and decline feed</h2>
          {data.feed.map((item) => (
            <div className="feed-item" key={item.id}>
              <div className="row">
                <strong>{item.title}</strong>
                <span className={`badge ${item.severity === "decline" ? "badge-bad" : item.severity === "warning" ? "badge-warn" : "badge-ok"}`}>
                  {item.severity}
                </span>
              </div>
              <div className="muted">{item.detail}</div>
            </div>
          ))}
        </div>
        <div className="panel">
          <h2>Quick card controls</h2>
          <div className="stack">
            {data.cards.map((card) => (
              <div key={card.id}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <strong>{card.label}</strong>
                  <span className="muted">···· {card.last4}</span>
                </div>
                <div className="muted">
                  Daily {formatUsd(card.dailySpentCents)} / {formatUsd(card.dailyCapCents)}
                </div>
                <CardControls card={card} compact />
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="panel">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
    </div>
  );
}

function SignedOut() {
  return (
    <div className="panel">
      <h1>Sign in required</h1>
      <p className="lede">This private ledger opens only for a signed-in viewer.</p>
    </div>
  );
}
