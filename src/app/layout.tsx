import type { Metadata } from "next";
import { IBM_Plex_Sans, Fraunces } from "next/font/google";
import { AppShell } from "@/components/AppShell";
import { getViewer, viewerLabel } from "@/lib/session";
import "./globals.css";

const sans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-sans",
});

const serif = Fraunces({
  subsets: ["latin"],
  variable: "--font-serif",
});

export const metadata: Metadata = {
  title: "Bot Spend Ledger",
  description: "Automated business finance and bot spend books for Alejandro Londono.",
};

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const identity = await getViewer();
  const viewer = identity.verified ? viewerLabel(identity) : null;
  return (
    <html lang="en">
      <body className={`${sans.variable} ${serif.variable}`}>
        <AppShell viewer={viewer}>{children}</AppShell>
      </body>
    </html>
  );
}
