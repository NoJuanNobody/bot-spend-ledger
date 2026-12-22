"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Bot = { id: string; name: string };
type Option = { id: string; name: string };

export function TokenManager({ bots }: { bots: Bot[] }) {
  const router = useRouter();
  const [botId, setBotId] = useState(bots[0]?.id ?? "");
  const [label, setLabel] = useState("Read-only budget");
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function createToken() {
    setError(null);
    const response = await fetch("/api/tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ botId, label }),
    });
    const payload = await response.json();
    if (!response.ok) {
      setError(payload.error ?? "Could not create token");
      return;
    }
    setToken(payload.token);
    router.refresh();
  }

  return (
    <div className="stack">
      <div className="row">
        <select value={botId} onChange={(event) => setBotId(event.target.value)}>
          {bots.map((bot) => (
            <option key={bot.id} value={bot.id}>{bot.name}</option>
          ))}
        </select>
        <input value={label} onChange={(event) => setLabel(event.target.value)} />
        <button className="btn btn-primary" onClick={() => void createToken()}>Create token</button>
      </div>
      {token && <div className="panel">New token: <code>{token}</code></div>}
      {error && <div className="badge badge-bad">{error}</div>}
    </div>
  );
}

export function RevokeButton({ id }: { id: string }) {
  const router = useRouter();
  return (
    <button
      className="btn"
      onClick={async () => {
        await fetch("/api/tokens", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ revokeId: id }),
        });
        router.refresh();
      }}
    >
      Revoke
    </button>
  );
}

export function RuleForm({ bots, projects, taxes }: { bots: Option[]; projects: Option[]; taxes: Option[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [matchValue, setMatchValue] = useState("");
  const [botId, setBotId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [taxCategoryId, setTaxCategoryId] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const response = await fetch("/api/rules", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        matchField: "merchant",
        matchValue,
        botId: botId || null,
        projectId: projectId || null,
        taxCategoryId: taxCategoryId || null,
      }),
    });
    const payload = await response.json();
    if (!response.ok) {
      setError(payload.error ?? "Could not save rule");
      return;
    }
    setName("");
    setMatchValue("");
    router.refresh();
  }

  return (
    <div className="stack">
      <div className="row">
        <input placeholder="Rule name" value={name} onChange={(event) => setName(event.target.value)} />
        <input placeholder="Merchant contains" value={matchValue} onChange={(event) => setMatchValue(event.target.value)} />
        <select value={botId} onChange={(event) => setBotId(event.target.value)}>
          <option value="">Bot</option>
          {bots.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
        </select>
        <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">Project</option>
          {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
        <select value={taxCategoryId} onChange={(event) => setTaxCategoryId(event.target.value)}>
          <option value="">Tax category</option>
          {taxes.map((tax) => <option key={tax.id} value={tax.id}>{tax.name}</option>)}
        </select>
        <button className="btn btn-primary" onClick={() => void save()}>Add rule</button>
      </div>
      {error && <div className="badge badge-bad">{error}</div>}
    </div>
  );
}
