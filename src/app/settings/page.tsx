import { referenceData } from "@/lib/queries";
import { getViewer } from "@/lib/session";
import { stripeConfigured } from "@/lib/stripe";
import { plaidConfigured } from "@/lib/plaid";
import { RevokeButton, RuleForm, TokenManager } from "@/components/SettingsPanels";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const viewer = await getViewer();
  if (!viewer.verified) {
    return <div className="panel"><h1>Sign in required</h1></div>;
  }
  const refs = await referenceData();

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="lede">Tagging rules, read-only bot tokens, and the live status of optional Stripe and Plaid keys.</p>
        </div>
      </div>

      <div className="split">
        <section className="panel">
          <h2>Integrations</h2>
          <p>Stripe secret: <strong>{stripeConfigured() ? "configured" : "not set, sample issuing is active"}</strong></p>
          <p>Stripe webhook secret: <strong>{process.env.STRIPE_WEBHOOK_SECRET ? "configured" : "not set, signed-in simulator calls are accepted"}</strong></p>
          <p>Plaid: <strong>{plaidConfigured() ? "configured" : "not set, sample sync is active"}</strong></p>
        </section>
        <section className="panel">
          <h2>Bot budget API</h2>
          <p className="lede">Bots call <code>GET /api/bot-budget/[botId]</code> with <code>Authorization: Bearer</code> and a token minted here. Tokens are stored as hashes.</p>
        </section>
      </div>

      <section className="panel" style={{ marginTop: 12 }}>
        <h2>Read-only bot tokens</h2>
        <TokenManager bots={refs.bots} />
        <table className="table" style={{ marginTop: 12 }}>
          <thead>
            <tr>
              <th>Bot</th>
              <th>Label</th>
              <th>Prefix</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {refs.tokens.map((token) => (
              <tr key={token.id}>
                <td>{token.bot_name}</td>
                <td>{token.label}</td>
                <td>{token.token_prefix}…</td>
                <td>{token.revoked_at ? "revoked" : "active"}</td>
                <td>{token.revoked_at ? null : <RevokeButton id={token.id} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel" style={{ marginTop: 12 }}>
        <h2>Tagging rules</h2>
        <RuleForm bots={refs.bots} projects={refs.projects} taxes={refs.taxes} />
        <table className="table" style={{ marginTop: 12 }}>
          <thead>
            <tr>
              <th>Rule</th>
              <th>Match</th>
              <th>Bot</th>
              <th>Project</th>
              <th>Tax</th>
            </tr>
          </thead>
          <tbody>
            {refs.rules.map((rule) => (
              <tr key={rule.id}>
                <td>{rule.name}</td>
                <td>{rule.match_field} contains {rule.match_value}</td>
                <td>{rule.bot_name ?? "—"}</td>
                <td>{rule.project_name ?? "—"}</td>
                <td>{rule.tax_name ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
