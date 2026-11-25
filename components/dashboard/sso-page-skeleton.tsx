import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export function SsoPageSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56 rounded-lg" />
        <Skeleton className="h-4 w-full max-w-md rounded-lg" />
      </div>
      <Card className="dashboard-card">
        <CardHeader className="space-y-3">
          <Skeleton className="h-6 w-40 rounded-lg" />
          <Skeleton className="h-4 w-72 rounded-lg" />
          <div className="flex gap-2">
            <Skeleton className="h-6 w-24 rounded-full" />
            <Skeleton className="h-6 w-32 rounded-full" />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <Skeleton className="h-20 w-full rounded-[12px]" />
          <Skeleton className="h-48 w-full rounded-[12px]" />
        </CardContent>
      </Card>
    </div>
  );
}
