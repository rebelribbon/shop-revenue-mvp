import { CustomerShopHeader } from "@/components/customer-shop-header";
import { readPublicShopBrand } from "@/domain/public-shop-brand";
import { readBookingSlots } from "@/domain/booking-slots";
import { notFound } from "next/navigation";
import { BookingForm } from "@/components/booking-form";
import { HydratedMain } from "@/components/hydrated-main";
import { readBooking } from "@/domain/booking";
import { isAutomotive } from "@/lib/business-types";
import { formatPhone } from "@/lib/phone-format";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Book a visit",
  robots: { index: false, follow: false },
};

export default async function BookPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const shop = await readBooking(slug);
  if (!shop) notFound();
  const brand = await readPublicShopBrand("booking", slug);
  const slots = await readBookingSlots(slug);
  return (
    <HydratedMain id="main-content" tabIndex={-1}>
      <CustomerShopHeader name={shop.name} brand={brand} />
      <p className="muted">{shop.name}</p>
      <h1>Book a visit</h1>
      <p>
        Choose an available time or ask us to arrange one. We’ll contact you to
        confirm your visit.
        {shop.phone && (
          <>
            {" "}
            In a hurry? Call{" "}
            <a href={`tel:${shop.phone}`}>{formatPhone(shop.phone)}</a>.
          </>
        )}
      </p>
      <BookingForm
        slots={slots}
        slug={slug}
        automotive={isAutomotive(shop.businessType)}
      />
    </HydratedMain>
  );
}
