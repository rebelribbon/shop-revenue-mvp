import { sql } from "drizzle-orm";
import { runInContext } from "@/db/tenant";
import { publicBrand, type CustomerShopBrand } from "@/lib/shop-workflow";
import { hashToken, isWellFormedToken } from "@/lib/tokens";
export async function readPublicShopBrand(
  kind: "portal" | "booking",
  key: string,
): Promise<CustomerShopBrand | undefined> {
  if (
    kind === "portal" ? !isWellFormedToken(key) : !/^[a-z0-9]{12,32}$/.test(key)
  )
    return;
  return runInContext(null, { type: "customer", id: null }, async (tx) => {
    const r = await tx.execute(
      sql`select app.read_public_shop_brand(${kind},${kind === "portal" ? hashToken(key) : key}) as brand`,
    );
    const raw = r.rows[0]?.brand as Record<string, unknown> | null;
    if (!raw) return;
    const parsed = publicBrand.safeParse(raw);
    if (!parsed.success) return;
    return {
      ...parsed.data,
      phone:
        typeof raw.phone === "string" && /^\+[1-9][0-9]{7,14}$/.test(raw.phone)
          ? raw.phone
          : null,
    };
  });
}
