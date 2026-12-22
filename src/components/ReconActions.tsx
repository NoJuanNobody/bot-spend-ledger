"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Option = { id: string; name: string };

export function ReconActions({
  itemId,
  bots,
  projects,
  taxes,
  current,
}: {
  itemId: string;
  bots: Option[];
  projects: Option[];
  taxes: Option[];
  current: { botId: string | null; projectId: string | null; taxCategoryId: string | null };
}) {
  const router = useRouter();
  const [botId, setBotId] = useState(current.botId ?? "");
  const [projectId, setProjectId] = useState(current.projectId ?? "");
  const [taxCategoryId, setTaxCategoryId] = useState(current.taxCategoryId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(action: "approve" | "categorize" | "reverse") {
    setBusy(true);
    setError(null);
    const response = await fetch(`/api/reconciliation/${itemId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action,
        botId: botId || null,
        projectId: projectId || null,
        taxCategoryId: taxCategoryId || null,
      }),
    });
    const payload = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(payload.error ?? "Action failed");
      return;
    }
    router.refresh();
  }

  return (
    <div className="stack">
      <div className="row">
        <select value={botId} onChange={(event) => setBotId(event.target.value)}>
          <option value="">Bot</option>
          {bots.map((bot) => (
            <option key={bot.id} value={bot.id}>{bot.name}</option>
          ))}
        </select>
        <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">Project</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>{project.name}</option>
          ))}
        </select>
        <select value={taxCategoryId} onChange={(event) => setTaxCategoryId(event.target.value)}>
          <option value="">Tax category</option>
          {taxes.map((tax) => (
            <option key={tax.id} value={tax.id}>{tax.name}</option>
          ))}
        </select>
      </div>
      <div className="row">
        <button className="btn" disabled={busy} onClick={() => act("approve")}>Approve</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => act("categorize")}>Categorize</button>
        <button className="btn btn-danger" disabled={busy} onClick={() => act("reverse")}>Reverse</button>
      </div>
      {error && <span className="badge badge-bad">{error}</span>}
    </div>
  );
}

export function FeedTools() {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);

  async function upload(file: File) {
    const form = new FormData();
    form.set("file", file);
    const response = await fetch("/api/feeds/csv", { method: "POST", body: form });
    const payload = await response.json();
    setMessage(response.ok ? `Imported ${payload.ingested} bank rows into the reconciliation queue.` : payload.error);
    router.refresh();
  }

  async function syncPlaid() {
    const response = await fetch("/api/feeds/plaid-sync", { method: "POST" });
    const payload = await response.json();
    setMessage(response.ok ? payload.message ?? `Synced ${payload.ingested ?? 0} Plaid rows.` : payload.error);
    router.refresh();
  }

  return (
    <div className="stack">
      <label className="field">
        Bank statement CSV
        <input
          type="file"
          accept=".csv,text/csv"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }}
        />
      </label>
      <div className="row">
        <button className="btn" onClick={() => void syncPlaid()}>Sync Plaid feed</button>
        <a className="btn" href="/sample-bank.csv">Download sample CSV</a>
      </div>
      {message && <div className="sample-banner">{message}</div>}
    </div>
  );
}
