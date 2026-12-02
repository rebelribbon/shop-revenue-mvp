/* eslint-disable @next/next/no-img-element -- Owner-provided inline brand images. */
import { formatPhone } from "@/lib/phone-format";
import type { CustomerShopBrand } from "@/lib/shop-workflow";

export function CustomerShopHeader({
  name,
  brand,
}: {
  name: string;
  brand?: CustomerShopBrand;
}) {
  if (!brand) return null;
  return (
    <section
      className="card customer-shop-header"
      aria-label="Your service shop"
    >
      {brand.logo && (
        <img src={brand.logo} alt={`${name} logo`} width={96} height={96} />
      )}
      <div>
        <strong>{name}</strong>
        {brand.tagline && <p>{brand.tagline}</p>}
        {brand.phone && (
          <a className="btn secondary" href={`tel:${brand.phone}`}>
            Questions? Call
            {brand.contactName
              ? ` ${brand.contactName}`
              : ` ${formatPhone(brand.phone)}`}
          </a>
        )}
      </div>
      {brand.photo && (
        <img
          src={brand.photo}
          alt={name}
          width={480}
          height={270}
          loading="lazy"
        />
      )}
    </section>
  );
}
