import type { ReactNode } from "react";

import { WaShell } from "@/components/dashboard/whatsapp-campaigns/wa-shell";

/** The setup menu (Overview, 1 Templates, 2 Contacts, 3 Campaigns, 4 Journey Builder) around every WhatsApp Campaigns page. */
export default function WhatsAppCampaignsLayout({ children }: { children: ReactNode }) {
  return <WaShell>{children}</WaShell>;
}
