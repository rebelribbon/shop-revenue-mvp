import Link from "next/link";
import { HydratedMain } from "@/components/hydrated-main";
import { requireFrontOfficeView } from "@/server/views/shop";
import { withTenant } from "@/db/tenant";
import { canManageTeam } from "@/domain/membership";
import { ForgetDevices } from "@/components/forget-devices";

const categories = [
  {
    key: "business",
    title: "Business",
    detail: "Contact details, pricing, customer records and scheduling.",
  },
  {
    key: "team",
    title: "Team & access",
    detail: "Invite employees and manage their roles and assignments.",
  },
  {
    key: "payments",
    title: "Billing & payments",
    detail: "Your subscription and your customer payment connection.",
  },
  {
    key: "documents",
    title: "Estimates & documents",
    detail: "Customer approval wording, inspections and saved work.",
  },
  {
    key: "account",
    title: "Account & security",
    detail: "Verification, remembered devices and signing out.",
  },
];
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string }>;
}) {
  const s = await requireFrontOfficeView("/app/settings");
  const management =
    s.role === "owner" ||
    (await withTenant(s.businessId, s.actor, canManageTeam));
  const owner = s.role === "owner" || s.role === "support";
  const { section } = await searchParams;
  const current = categories.find((c) => c.key === section);
  const groups: Record<string, [string, string][]> = {
    business: owner
      ? [
          ["/app/settings/business", "Business profile & rates"],
          ["/app/settings/workflow", "Parts pricing & customer details"],
          ["/app/settings/import", "Import customers & vehicles"],
          ["/app/settings/export", "Export shop records"],
          ["/app/settings/booking", "Booking times & requests"],
          ["/app/settings/follow-ups", "Follow-ups, reviews & weekly summary"],
          ["/start", "Business setup checklist"],
        ]
      : [],
    team:
      management || s.role === "support"
        ? [
            ["/app/settings/team", "Employees & permissions"],
            ["/app/settings/support-access", "Support access"],
          ]
        : [],
    payments: owner
      ? [
          ["/app/settings/billing", "Shop Revenue subscription"],
          ["/app/settings/payments", "Connect or manage Stripe"],
          ["/app/settings/invoices", "Invoices & deposits"],
          ["/app/settings/quickbooks", "QuickBooks connection"],
        ]
      : [],
    documents: owner
      ? [
          ["/app/settings/approval", "Customer approval wording"],
          ["/app/settings/inspection", "Inspection scope & media requirements"],
          ["/app/settings/common-jobs", "Common jobs & saved prices"],
          ["/app/settings/documents", "Additional documents to sign"],
          ["/app/settings/invoices", "Invoice layout & deposits"],
        ]
      : [],
    account: [
      [
        "/verify?settings=1&next=/app/settings?section=account",
        "Email codes or authenticator",
      ],
    ],
  };
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      {current && (
        <p>
          <Link href="/app/settings">All settings</Link>
        </p>
      )}
      <h1>{current?.title ?? "Settings"}</h1>
      <p>
        {current?.detail ?? "Choose a category to find the setting you need."}
      </p>
      <div className="settings-grid">
        {current
          ? (groups[current.key] ?? []).map(([href, title], i) => (
              <Link
                className="card settings-link"
                href={href}
                key={href}
                data-page-primary={i === 0 || undefined}
              >
                <strong>{title}</strong>
                <span>Open setting</span>
              </Link>
            ))
          : categories
              .filter((c) => (groups[c.key]?.length ?? 0) > 0)
              .map((c, i) => (
                <Link
                  className="card settings-link"
                  href={`/app/settings?section=${c.key}`}
                  key={c.key}
                  data-page-primary={i === 0 || undefined}
                >
                  <strong>{c.title}</strong>
                  <span>{c.detail}</span>
                  <span>Open category</span>
                </Link>
              ))}
      </div>
      {current?.key === "account" && (
        <>
          <ForgetDevices />
          <form action="/auth/sign-out" method="post">
            <button className="btn secondary">Sign out</button>
          </form>
        </>
      )}
    </HydratedMain>
  );
}
