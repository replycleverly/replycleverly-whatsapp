import { BookingPageContent } from "@/components/dashboard/booking/booking-page-content";
import { requireRoutePermission } from "@/lib/access/route-guard";
import type { BookingViewKey } from "@/lib/booking/types";

const VIEWS: BookingViewKey[] = ["today", "upcoming", "attention", "all"];

function parseView(value: string | string[] | undefined): BookingViewKey {
  const raw = Array.isArray(value) ? value[0] : value;
  return VIEWS.includes(raw as BookingViewKey)
    ? (raw as BookingViewKey)
    : "today";
}

export default async function BookingPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  await requireRoutePermission("/dashboard/booking");

  const params = await searchParams;
  return <BookingPageContent view={parseView(params.view)} />;
}
