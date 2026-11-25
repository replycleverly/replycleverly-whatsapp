import Link from "next/link";
import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";

import { BrandingPayment } from "@/components/dashboard/checkout/branding-payment";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BUSINESS_SETTINGS_PATH } from "@/lib/business/constants";
import { requireRoutePermission } from "@/lib/access/route-guard";

type CheckoutPageProps = {
  searchParams: Promise<{
    category?: string;
    team_id?: string;
  }>;
};

function CheckoutSkeleton() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-64 rounded-[20px]" />
    </div>
  );
}

async function CheckoutContent({
  searchParams,
}: {
  searchParams: CheckoutPageProps["searchParams"];
}) {
  const params = await searchParams;
  const category = params.category?.trim() ?? "";
  const teamId = params.team_id?.trim() || null;

  if (category !== "branding") {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <CheckoutHeader />
        <p className="text-sm text-rc-gray-400">
          No checkout category selected. Choose a product from your business
          settings to continue.
        </p>
        <Button
          asChild
          variant="outline"
          className="w-fit rounded-[10px] border-rc-gray-100"
        >
          <Link href={BUSINESS_SETTINGS_PATH}>Go to businesses</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <CheckoutHeader />
      <BrandingPayment teamId={teamId} />
    </div>
  );
}

function CheckoutHeader() {
  return (
    <>
      <Button
        variant="ghost"
        asChild
        className="w-fit gap-2 rounded-[10px] px-0 text-rc-gray-400 hover:bg-transparent hover:text-rc-navy"
      >
        <Link href={BUSINESS_SETTINGS_PATH}>
          <ArrowLeft className="size-4" aria-hidden />
          Back to businesses
        </Link>
      </Button>
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-rc-navy md:text-3xl">
          Checkout
        </h1>
        <p className="mt-2 text-sm text-rc-gray-600">
          Complete your plan upgrade or add-on purchase.
        </p>
      </div>
    </>
  );
}

export default async function CheckoutPage({ searchParams }: CheckoutPageProps) {
  await requireRoutePermission("/dashboard/settings/checkout");

  return (
    <Suspense fallback={<CheckoutSkeleton />}>
      <CheckoutContent searchParams={searchParams} />
    </Suspense>
  );
}
