import { headers } from "next/headers";
import { getIdentity, requireIdentity, type VerifiedIdentity } from "../../cursor/identity";

export async function getViewer() {
  return getIdentity(await headers());
}

export async function requireViewer(request: Request): Promise<VerifiedIdentity | Response> {
  return requireIdentity(request);
}

export function viewerLabel(identity: VerifiedIdentity): string {
  if (identity.kind === "key") return identity.name || "API key";
  return identity.name || identity.email || "Signed in";
}
