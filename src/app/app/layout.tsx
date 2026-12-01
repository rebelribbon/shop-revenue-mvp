import { CorrespondenceProvider } from "@/components/correspondence";
import { isAutomotive } from "@/lib/business-types";
import { QuickFind } from "@/components/quick-find";
import { WorkspaceIcon } from "@/components/workspace-icon";
import { WorkspaceNavigation } from "@/components/workspace-navigation";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { business } from "@/db/schema";
import { withTenant } from "@/db/tenant";
import { requireShopSession } from "@/server/views/shop";
import { shopBillingAccess } from "@/domain/billing";
import { daysUntil } from "@/lib/billing";
import { listTasks } from "@/domain/tasks";
import { RoHandoffNotifications } from "@/components/ro-handoff-notifications";
import { readOnboarding } from "@/domain/onboarding";

export default async function ShopLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const s = await requireShopSession("/app");
  const { b, billing, now, tasksDue } = await withTenant(
    s.businessId,
    s.actor,
    async (tx) => {
      const now = new Date();
      const [b] = await tx
        .select({
          legalName: business.legalName,
          dba: business.dba,
          businessType: business.businessType,
          timezone: business.timezone,
        })
        .from(business)
        .where(eq(business.id, s.businessId));
      return {
        b,
        billing: await shopBillingAccess(tx, now),
        now,
        tasksDue: (await listTasks(tx, now)).due.length,
      };
    },
  );
  const owner = s.role === "owner";
  const requestHeaders = await headers();
  const path = requestHeaders.get("x-workspace-path");
  const query = new URLSearchParams(
    requestHeaders.get("x-workspace-query") ?? "",
  );
  const auto = isAutomotive(b?.businessType ?? "automotive");
  const unified = process.env.AUTOMOTIVE_UNIFIED_DEFAULT !== "false";
  if (
    owner &&
    path === "/app/settings/billing" &&
    query.has("started") &&
    s.actor.authSubject
  ) {
    const setup = await readOnboarding(s.actor.authSubject);
    if (setup.version > 0 && !setup.completed)
      redirect("/start?billing=returned");
  }
  if (auto && unified && path === "/app/customers/new")
    redirect("/automotive?view=customers&newCustomer=1");
  if (auto && unified && path === "/app/settings")
    redirect("/automotive?view=settings");

  // Redirect before returning any legacy sidebar, header or navigation.
  // Preserve bookmarked follow-up filters and Home Services routes.
  if (auto && unified && path === "/app") {
    if (!["category", "view", "q", "page"].some((key) => query.get(key)))
      redirect("/automotive");
  }
  if (auto && owner && path === "/app/settings/billing")
    redirect(
      `/automotive?view=billing${query.get("started") ? "&started=1" : ""}`,
    );
  if (auto && unified && owner && path === "/app/settings/payments") {
    const target = new URLSearchParams({ view: "payments" });
    const outcome = query.get("stripe");
    if (outcome) target.set("stripe", outcome);
    redirect(`/automotive?${target.toString()}`);
  }
  const billingLink = (text: string) =>
    owner ? <Link href="/app/settings/billing">{text} →</Link> : null;
  return (
    <>
      {s.supportSession && (
        <div className="banner" data-support-view role="alert">
          <span>
            Viewing <strong>{s.supportSession.businessName}</strong> as support
            (read-only) until{" "}
            {s.supportSession.expiresAt.toLocaleTimeString("en-US", {
              timeZone: b?.timezone ?? "America/Chicago",
              hour: "numeric",
              minute: "2-digit",
              timeZoneName: "short",
            })}{" "}
            .
          </span>
          <form action="/admin/view-as/end" method="post">
            <input type="hidden" name="sessionId" value={s.supportSession.id} />
            <button className="btn secondary">End view-as</button>
          </form>
        </div>
      )}
      <div
        className={`workspace-shell${auto && unified ? " automotive-native" : ""}`}
      >
        <aside className="workspace-sidebar">
          <Link
            href={auto && unified ? "/automotive" : "/app"}
            className="workspace-brand"
          >
            <span className="workspace-brand-mark" aria-hidden="true">
              {auto && unified
                ? "S"
                : (b?.dba || b?.legalName || "S")
                    .trim()
                    .charAt(0)
                    .toUpperCase()}
            </span>
            {b?.dba || b?.legalName}
          </Link>
          <WorkspaceNavigation
            automotive={isAutomotive(b?.businessType ?? "automotive")}
            unifiedAutomotive={auto && unified}
            canSeeMoney={s.role === "owner"}
            technicianOnly={s.role === "technician"}
            counts={{ "/app/tasks": tasksDue }}
          />
        </aside>
        <header className="workspace-header">
          {s.actor.type === "user" && (
            <RoHandoffNotifications key={`${s.businessId}:${s.actor.id}`} />
          )}
          <Link
            href={
              isAutomotive(b?.businessType ?? "automotive")
                ? "/automotive"
                : "/app"
            }
            aria-label="Go home"
            className="workspace-mobile-brand"
          >
            {b?.dba || b?.legalName}
          </Link>
          {isAutomotive(b?.businessType ?? "automotive") && (
            <Link
              className="btn secondary workspace-automotive-link"
              href="/automotive"
            >
              Automotive
            </Link>
          )}
          {s.role !== "technician" && (
            <QuickFind
              automotive={isAutomotive(b?.businessType ?? "automotive")}
            />
          )}
          {s.role !== "technician" && (
            <Link
              className="btn new-button"
              href={auto && unified ? "/automotive?new=1" : "/app/create"}
              aria-label="New"
            >
              <span aria-hidden="true">+</span>
              <span className="new-label" aria-hidden="true">
                New
              </span>
            </Link>
          )}
          {s.role !== "technician" && (
            <Link
              className="btn secondary icon-button"
              href="/app/settings"
              aria-label="Settings"
              title="Settings"
            >
              <WorkspaceIcon name="settings" />
            </Link>
          )}
          {s.role === "technician" && (
            <form
              className="workspace-sign-out"
              action="/auth/sign-out"
              method="post"
            >
              <button className="btn secondary">Sign out</button>
            </form>
          )}
        </header>
        <div className="workspace-body">
          {billing.kind === "unavailable" && (
            <p className="notice error">
              Subscription billing needs attention.{" "}
              {billingLink("Contact the owner to restore billing")}
            </p>
          )}
          {billing.kind === "setup" && (
            <div className="notice setup-notice" data-billing="setup">
              {owner
                ? billingLink("Start your 14-day free trial to make changes")
                : "Ask the shop owner to start the Shop Revenue subscription so you can make changes."}
            </div>
          )}
          {billing.kind === "grace" && (
            <div
              className="notice setup-notice"
              role="alert"
              data-billing="grace"
            >
              The last Shop Revenue payment didn’t go through.{" "}
              {owner
                ? billingLink(
                    `Update the card within ${daysUntil(billing.lockAt, now)} days`,
                  )
                : "Let the shop owner know."}
            </div>
          )}
          {billing.kind === "locked" && (
            <div className="banner" role="alert" data-billing="locked">
              <span>
                Read-only: the Shop Revenue subscription is{" "}
                {billing.reason === "payment_failed" ? "unpaid" : "inactive"}.
                You can view and export records but can’t make changes.{" "}
                {owner ? "" : "Ask the shop owner to update billing."}
              </span>
              {billingLink("Fix billing")}
            </div>
          )}
          {billing.kind === "full" &&
            billing.trialEndsAt &&
            !billing.cancelAt &&
            owner &&
            daysUntil(billing.trialEndsAt, now) <= 3 && (
              <div className="notice setup-notice" data-billing="trial">
                Your free trial ends in {daysUntil(billing.trialEndsAt, now)}{" "}
                days. Your card on file will be charged then.{" "}
                {billingLink("Review billing")}
              </div>
            )}
          {s.actor.type === "user" && s.role !== "technician" ? (
            <CorrespondenceProvider>{children}</CorrespondenceProvider>
          ) : (
            children
          )}
        </div>
        <WorkspaceNavigation
          mobile
          automotive={isAutomotive(b?.businessType ?? "automotive")}
          unifiedAutomotive={auto && unified}
          canSeeMoney={s.role === "owner"}
          technicianOnly={s.role === "technician"}
          counts={{ "/app/tasks": tasksDue }}
        />
      </div>
    </>
  );
}
