import { ConversationsHeading } from "@/components/dashboard/conversations/conversations-heading";

export default function ConversationsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <ConversationsHeading />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[20px] border border-border bg-card">
        {children}
      </div>
    </div>
  );
}
