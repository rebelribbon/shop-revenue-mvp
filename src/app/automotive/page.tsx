import { redirect } from "next/navigation";
import { automotiveDestination } from "@/lib/automotive-destination";

// Compatibility for existing links and Stripe returns. Application screens are
// normal React pages in the shared industry-aware /app shell.
export default async function AutomotiveEntry({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(automotiveDestination(await searchParams));
}
