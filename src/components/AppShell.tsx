"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/ledger", label: "Ledger" },
  { href: "/cards", label: "Cards & swipes" },
  { href: "/reconciliation", label: "Reconciliation" },
  { href: "/settings", label: "Settings" },
];

export function AppShell({
  viewer,
  children,
}: {
  viewer: string | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  return (
    <div className="shell">
      <aside className="sidebar">
        <div>
          <div className="brand-kicker">Centech books</div>
          <h1 className="brand-title">Bot Spend Ledger</h1>
        </div>
        <nav className="nav">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} data-active={pathname === link.href}>
              {link.label}
            </Link>
          ))}
        </nav>
        <div className="muted" style={{ marginTop: "auto", color: "#cbbba4", fontSize: 13 }}>
          {viewer ? `Signed in as ${viewer}` : "Sign in required"}
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
