import { LegalDocument } from "@/components/legal/legal-document";
import { LegalPageLayout } from "@/components/legal/legal-page-layout";
import { PRIVACY_SECTIONS } from "@/lib/public/legal-content";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy | ReplyCleverly",
  description:
    "Privacy Policy describing how ReplyCleverly collects, uses, and protects your information.",
};

export default function PrivacyPolicyPage() {
  return (
    <LegalPageLayout variant="privacy">
      <LegalDocument sections={PRIVACY_SECTIONS} />
    </LegalPageLayout>
  );
}
