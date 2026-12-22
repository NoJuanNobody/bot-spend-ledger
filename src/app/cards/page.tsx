import { listCards } from "@/lib/queries";
import { formatUsd } from "@/lib/money";
import { getViewer } from "@/lib/session";
import { CardControls } from "@/components/CardControls";
import { SwipeSimulator } from "@/components/SwipeSimulator";

export const dynamic = "force-dynamic";

export default async function CardsPage() {
  const viewer = await getViewer();
  if (!viewer.verified) {
    return <div className="panel"><h1>Sign in required</h1></div>;
  }
  const cards = await listCards();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Virtual cards</h1>
          <p className="lede">Per-bot issuing cards with transaction, daily, and monthly caps, merchant rules, and instant freeze.</p>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <h2>Live swipe simulator</h2>
        <p className="lede">Each swipe runs the same authorization engine as the Stripe Issuing webhook, then can settle straight into the ledger.</p>
        <SwipeSimulator cards={cards.map((card) => ({ id: card.id, label: card.label, last4: card.last4 }))} />
      </div>

      <div className="stack">
        {cards.map((card) => (
          <section className="panel" key={card.id}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div>
                <h2 style={{ margin: 0 }}>{card.label}</h2>
                <div className="muted">{card.botName} · {card.projectName} · {card.brand} ···· {card.last4}</div>
              </div>
              <span className={`badge ${card.status === "frozen" ? "badge-bad" : "badge-ok"}`}>{card.status}</span>
            </div>
            <p className="muted">
              Spent today {formatUsd(card.dailySpentCents)} of {formatUsd(card.dailyCapCents)}. This month {formatUsd(card.monthlySpentCents)} of {formatUsd(card.monthlyCapCents)}.
            </p>
            <CardControls card={card} />
          </section>
        ))}
      </div>
    </>
  );
}
