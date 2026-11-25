import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export function ProfilePageSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div className="space-y-2">
        <Skeleton className="h-8 w-48 rounded-lg bg-muted" />
        <Skeleton className="h-4 w-full max-w-md rounded-lg bg-muted" />
      </div>
      <Card className="dashboard-card">
        <CardHeader>
          <Skeleton className="h-6 w-40 rounded-lg bg-muted" />
          <Skeleton className="h-4 w-64 rounded-lg bg-muted" />
        </CardHeader>
        <CardContent className="space-y-4">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="space-y-2">
              <Skeleton className="h-3 w-24 rounded bg-muted" />
              <Skeleton className="h-5 w-full max-w-xs rounded bg-muted" />
            </div>
          ))}
        </CardContent>
      </Card>
      <Card className="dashboard-card">
        <CardHeader>
          <Skeleton className="h-6 w-36 rounded-lg bg-muted" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-11 w-full rounded-[10px] bg-muted" />
        </CardContent>
      </Card>
    </div>
  );
}
