import { ledgerExplorer, referenceData } from "@/lib/queries";
import { formatUsd } from "@/lib/money";
import { getViewer } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function LedgerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await getViewer();
  if (!viewer.verified) {
    return <div className="panel"><h1>Sign in required</h1></div>;
  }
  const params = await searchParams;
  const filters = {
    accountId: single(params.accountId),
    botId: single(params.botId),
    projectId: single(params.projectId),
    taxCategoryId: single(params.taxCategoryId),
    from: single(params.from),
    to: single(params.to),
  };
  const [data, refs] = await Promise.all([ledgerExplorer(filters), referenceData()]);
  const exportQuery = new URLSearchParams(
    Object.entries(filters).filter((entry): entry is [string, string] => Boolean(entry[1])),
  ).toString();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Ledger explorer</h1>
          <p className="lede">Append-only journal lines. Corrections are reversing entries, never edits to posted rows.</p>
        </div>
        <div className="row">
          <span className={`badge ${data.balanced ? "badge-ok" : "badge-bad"}`}>
            {data.balanced ? "Debits equal credits" : "Out of balance"}
          </span>
          <a className="btn btn-primary" href={`/api/ledger/export${exportQuery ? `?${exportQuery}` : ""}`}>
            Export CPA CSV
          </a>
        </div>
      </div>

      <form className="panel row" method="get">
        <label className="field">
          Account
          <select name="accountId" defaultValue={filters.accountId ?? ""}>
            <option value="">All accounts</option>
            {refs.accounts.map((account) => (
              <option key={account.id} value={account.id}>{account.code} {account.name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Bot
          <select name="botId" defaultValue={filters.botId ?? ""}>
            <option value="">All bots</option>
            {refs.bots.map((bot) => (
              <option key={bot.id} value={bot.id}>{bot.name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Project
          <select name="projectId" defaultValue={filters.projectId ?? ""}>
            <option value="">All projects</option>
            {refs.projects.map((project) => (
              <option key={project.id} value={project.id}>{project.name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Tax category
          <select name="taxCategoryId" defaultValue={filters.taxCategoryId ?? ""}>
            <option value="">All categories</option>
            {refs.taxes.map((tax) => (
              <option key={tax.id} value={tax.id}>{tax.name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          From
          <input type="date" name="from" defaultValue={filters.from ?? ""} />
        </label>
        <label className="field">
          To
          <input type="date" name="to" defaultValue={filters.to ?? ""} />
        </label>
        <button className="btn" type="submit">Filter</button>
      </form>

      <div className="panel" style={{ marginTop: 12, overflowX: "auto" }}>
        <h2>Trial balance</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Account</th>
              <th>Debits</th>
              <th>Credits</th>
              <th>Balance</th>
            </tr>
          </thead>
          <tbody>
            {data.trialBalance.map((row) => (
              <tr key={row.accountId}>
                <td>{row.code} {row.name}</td>
                <td>{formatUsd(row.debitCents)}</td>
                <td>{formatUsd(row.creditCents)}</td>
                <td>{formatUsd(row.balanceCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="panel" style={{ marginTop: 12, overflowX: "auto" }}>
        <table className="table">
          <thead>
            <tr>
              <th>Posted</th>
              <th>Entry</th>
              <th>Account</th>
              <th>Debit</th>
              <th>Credit</th>
              <th>Bot / project / tax</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row, index) => (
              <tr key={`${row.entry_id}-${index}`}>
                <td>{new Date(row.posted_at).toLocaleString("en-US", { timeZone: "America/New_York" })}</td>
                <td>
                  <div>{row.description}</div>
                  <div className="muted">{row.source}{row.reversed ? " · reversed" : ""}{row.reverses_entry_id ? " · reversal" : ""}</div>
                </td>
                <td>{row.account_code} {row.account_name}</td>
                <td>{row.direction === "debit" ? formatUsd(row.amount_cents) : ""}</td>
                <td>{row.direction === "credit" ? formatUsd(row.amount_cents) : ""}</td>
                <td className="muted">{[row.bot_name, row.project_name, row.tax_name].filter(Boolean).join(" · ") || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
