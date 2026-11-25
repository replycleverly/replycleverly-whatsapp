import { LegalDocument } from "@/components/legal/legal-document";
import { LegalPageLayout } from "@/components/legal/legal-page-layout";
import { TERMS_SECTIONS } from "@/lib/public/legal-content";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms of Service | ReplyCleverly",
  description:
    "Terms of Service governing your use of the ReplyCleverly customer communication platform.",
};

export default function TermsPage() {
  return (
    <LegalPageLayout variant="terms">
      <LegalDocument sections={TERMS_SECTIONS} />
    </LegalPageLayout>
  );
}
