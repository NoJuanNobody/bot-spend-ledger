"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Card = {
  id: string;
  label: string;
  status: "active" | "frozen";
  perTxCapCents: number;
  dailyCapCents: number;
  monthlyCapCents: number;
  allowedMccs: string[];
  blockedMccs: string[];
};

export function CardControls({ card, compact = false }: { card: Card; compact?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [perTx, setPerTx] = useState(String(card.perTxCapCents / 100));
  const [daily, setDaily] = useState(String(card.dailyCapCents / 100));
  const [monthly, setMonthly] = useState(String(card.monthlyCapCents / 100));
  const [allowed, setAllowed] = useState(card.allowedMccs.join(", "));
  const [blocked, setBlocked] = useState(card.blockedMccs.join(", "));

  async function patch(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/cards/${card.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(payload.error ?? "Card update failed");
      return;
    }
    router.refresh();
  }

  function dollarsToCents(value: string): number {
    return Math.round(Number(value) * 100);
  }

  return (
    <div className="stack">
      <div className="row">
        <button
          className={card.status === "frozen" ? "btn btn-primary" : "btn btn-danger"}
          disabled={busy}
          onClick={() => patch({ status: card.status === "frozen" ? "active" : "frozen" })}
        >
          {card.status === "frozen" ? "Unfreeze" : "Freeze"}
        </button>
        <span className={`badge ${card.status === "frozen" ? "badge-bad" : "badge-ok"}`}>{card.status}</span>
      </div>
      {!compact && (
        <>
          <div className="row">
            <label className="field">
              Per transaction
              <input value={perTx} onChange={(event) => setPerTx(event.target.value)} />
            </label>
            <label className="field">
              Daily cap
              <input value={daily} onChange={(event) => setDaily(event.target.value)} />
            </label>
            <label className="field">
              Monthly cap
              <input value={monthly} onChange={(event) => setMonthly(event.target.value)} />
            </label>
          </div>
          <label className="field">
            Allowed merchant categories
            <input value={allowed} onChange={(event) => setAllowed(event.target.value)} />
          </label>
          <label className="field">
            Blocked merchant categories
            <input value={blocked} onChange={(event) => setBlocked(event.target.value)} />
          </label>
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              patch({
                perTxCapCents: dollarsToCents(perTx),
                dailyCapCents: dollarsToCents(daily),
                monthlyCapCents: dollarsToCents(monthly),
                allowedMccs: allowed.split(",").map((item) => item.trim()).filter(Boolean),
                blockedMccs: blocked.split(",").map((item) => item.trim()).filter(Boolean),
              })
            }
          >
            Save limits
          </button>
        </>
      )}
      {error && <div className="badge badge-bad">{error}</div>}
    </div>
  );
}
