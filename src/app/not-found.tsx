import { HydratedMain } from "@/components/hydrated-main";
import Link from "next/link";

export default function NotFound() {
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <h1>We couldn’t find that page</h1>
      <p>
        If a shop sent you this link for an estimate, invoice, or booking, it
        may have expired or been replaced. Contact the shop and they can text or
        email you a fresh one in a few seconds.
      </p>
      <p className="muted">
        Staff: the address may be mistyped. Go back to your workspace and use
        the menu or search.
      </p>
      <Link className="btn primary" href="/app">
        Return to workspace
      </Link>
    </HydratedMain>
  );
}
