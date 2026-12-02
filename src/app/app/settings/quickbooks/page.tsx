import Link from "next/link";
import { requireOwnerView } from "@/server/views/shop";
import { HydratedMain } from "@/components/hydrated-main";
import { QuickBooksControls } from "@/components/quickbooks-controls";
import { quickBooksConnectionStatus } from "@/domain/quickbooks";
import { quickBooksConfigured } from "@/lib/quickbooks";
const messages: Record<string, string> = {
  connected: "QuickBooks connection verified.",
  canceled: "QuickBooks connection canceled. Nothing was exported.",
  expired:
    "This connection request expired or was already used. Start connecting again.",
  error: "QuickBooks did not complete the connection. Start again.",
  "sign-in": "Sign in and complete verification, then start connecting again.",
};
export default async function QuickBooksSettings({
  searchParams,
}: {
  searchParams: Promise<{ result?: string }>;
}) {
  const s = await requireOwnerView("/app/settings/quickbooks"),
    p = await searchParams;
  const owner = s.role === "owner" && s.actor.type === "user";
  const connection = owner ? await quickBooksConnectionStatus(s) : null,
    configured = quickBooksConfigured();
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <p>
        <Link href="/app/settings?section=payments">Billing & payments</Link>
      </p>
      <h1>QuickBooks</h1>
      <p>Connect your QuickBooks Online company and verify access.</p>
      {p.result && messages[p.result] && (
        <p className="notice" role="status">
          {messages[p.result]}
        </p>
      )}
      <section className="card stack">
        <h2>
          {connection?.connected
            ? "Connected to QuickBooks"
            : "QuickBooks is not connected"}
        </h2>
        {connection?.connected && (
          <>
            <p>
              <strong>{connection.companyName}</strong> ·{" "}
              {connection.environment === "production"
                ? "Live company"
                : "Sandbox company"}
            </p>
            <p>
              Last verified:{" "}
              {connection.lastVerifiedAt.toLocaleDateString("en-US", {
                timeZone: "America/Chicago",
              })}
              .
            </p>
          </>
        )}
        {!configured && (
          <p className="notice">
            The connector is prepared. Shop Revenue’s Intuit app must be
            registered and activated before shops can connect.
          </p>
        )}
        <p>
          Invoice and payment sync is not enabled. Your bookkeeper can use the
          existing exports while account, item and sales tax mappings are
          verified with your QuickBooks company.
        </p>
        {owner ? (
          <QuickBooksControls
            configured={configured}
            connected={!!connection?.connected}
          />
        ) : (
          <p>Only the shop owner can manage this connection.</p>
        )}
        <Link href="/app/settings/export">Export shop records</Link>
      </section>
    </HydratedMain>
  );
}
