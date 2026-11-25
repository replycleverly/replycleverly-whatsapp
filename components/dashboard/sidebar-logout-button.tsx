"use client";

import { useDashboardSidebar } from "@/components/dashboard/dashboard-sidebar-context";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";

const navButtonClassName =
  "h-10 w-full justify-start gap-2 rounded-[10px] px-2 font-normal text-content-medium hover:bg-sidebar-accent hover:text-sidebar-foreground";

export function SidebarLogoutButton() {
  const router = useRouter();
  const { closeSidebar } = useDashboardSidebar();

  const handleLogout = async () => {
    closeSidebar();
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/auth/login");
  };

  return (
    <Button
      type="button"
      variant="ghost"
      onClick={handleLogout}
      className={cn(navButtonClassName, "text-muted-foreground")}
    >
      <LogOut className="size-4 shrink-0" aria-hidden />
      <span>Log out</span>
    </Button>
  );
}
