"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type CardOption = { id: string; label: string; last4: string };

export function SwipeSimulator({ cards }: { cards: CardOption[] }) {
  const router = useRouter();
  const [cardId, setCardId] = useState(cards[0]?.id ?? "");
  const [amount, setAmount] = useState("48.20");
  const [merchant, setMerchant] = useState("Railway");
  const [mcc, setMcc] = useState("4816");
  const [settle, setSettle] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function swipe() {
    setBusy(true);
    setResult(null);
    const response = await fetch("/api/simulator/swipe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        cardId,
        amountCents: Math.round(Number(amount) * 100),
        merchantName: merchant,
        merchantCategory: mcc,
        settle,
      }),
    });
    const payload = await response.json();
    setBusy(false);
    if (!response.ok) {
      setResult(payload.error ?? "Swipe failed");
      return;
    }
    const decision = payload.decision;
    const settlement = payload.settlement?.message ? ` ${payload.settlement.message}.` : "";
    const reason = decision.reason.endsWith(".") ? decision.reason : `${decision.reason}.`;
    setResult(`${reason}${settlement ? ` ${settlement}` : ""}`);
    router.refresh();
  }

  return (
    <div className="stack">
      <label className="field">
        Card
        <select value={cardId} onChange={(event) => setCardId(event.target.value)}>
          {cards.map((card) => (
            <option key={card.id} value={card.id}>
              {card.label} · {card.last4}
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <label className="field">
          Amount
          <input value={amount} onChange={(event) => setAmount(event.target.value)} />
        </label>
        <label className="field">
          Merchant
          <input value={merchant} onChange={(event) => setMerchant(event.target.value)} />
        </label>
        <label className="field">
          MCC
          <input value={mcc} onChange={(event) => setMcc(event.target.value)} />
        </label>
      </div>
      <label className="row">
        <input type="checkbox" checked={settle} onChange={(event) => setSettle(event.target.checked)} />
        Settle immediately to the ledger if approved
      </label>
      <div className="row">
        <button className="btn btn-primary" disabled={busy || !cardId} onClick={swipe}>
          Run live swipe
        </button>
        <button className="btn" type="button" onClick={() => { setMerchant("UNKNOWN VENDOR XYZ"); setAmount("36.00"); setMcc("5734"); }}>
          Unfamiliar merchant
        </button>
        <button className="btn" type="button" onClick={() => { setMerchant("OpenAI"); setAmount("900.00"); setMcc("5734"); }}>
          Over cap
        </button>
        <button className="btn" type="button" onClick={() => { setMerchant("Sunset Lounge"); setAmount("42.00"); setMcc("5813"); }}>
          Blocked category
        </button>
      </div>
      {result && <div className="panel">{result}</div>}
    </div>
  );
}
