import { Badge } from "@/components/ui/badge";
import type { ProfilePageData } from "@/lib/profile/types";
import { Building2, Crown, Users } from "lucide-react";

type ProfileDetailsProps = {
  profile: ProfilePageData;
};

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground sm:col-start-1">
        {label}
      </dt>
      <dd className="min-w-0 text-sm font-medium text-foreground sm:col-start-2">
        {children}
      </dd>
    </>
  );
}

export function ProfileDetails({ profile }: ProfileDetailsProps) {
  const levelLabel =
    profile.userLevel === "org" ? "Org level" : "Team level";

  return (
    <dl className="grid gap-x-4 gap-y-4 sm:grid-cols-[10rem_1fr] sm:items-center">
      <DetailRow label="Email">
        <span className="break-all">{profile.email}</span>
      </DetailRow>

      <DetailRow label="User ID">
        <span className="break-all font-mono text-xs sm:text-sm">
          {profile.userId}
        </span>
      </DetailRow>

      <DetailRow label="User level">
        <Badge
          variant="outline"
          className="w-fit gap-1.5 rounded-[8px] border-border bg-surface-hover font-medium text-foreground"
        >
          {profile.userLevel === "org" ? (
            <Building2 className="size-3.5" aria-hidden />
          ) : (
            <Users className="size-3.5" aria-hidden />
          )}
          {levelLabel}
        </Badge>
      </DetailRow>

      {profile.userLevel === "org" && profile.orgName ? (
        <DetailRow label="Organization">
          <span>{profile.orgName}</span>
        </DetailRow>
      ) : null}

      {profile.userLevel === "team" && profile.teamName ? (
        <DetailRow label="Team">
          <span>{profile.teamName}</span>
        </DetailRow>
      ) : null}

      {profile.isOrgOwner ? (
        <DetailRow label="Role">
          <Badge className="w-fit gap-1.5 rounded-[8px] border-transparent bg-[var(--accent-soft)] font-medium text-foreground hover:bg-[var(--accent-soft)]">
            <Crown className="size-3.5" aria-hidden />
            Org Owner
          </Badge>
        </DetailRow>
      ) : null}
    </dl>
  );
}
