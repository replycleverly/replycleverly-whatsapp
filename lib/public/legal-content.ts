export const LEGAL_LAST_UPDATED = "May 22, 2026";
export const LEGAL_COPYRIGHT_YEAR = 2026;

export const LEGAL_COUNSEL_NOTICE =
  "This document is provided for informational purposes only and should be reviewed by qualified legal counsel before production use.";

export type LegalSection = {
  id: string;
  title: string;
  paragraphs: string[];
};

export const TERMS_SECTIONS: LegalSection[] = [
  {
    id: "acceptance",
    title: "Acceptance of Terms",
    paragraphs: [
      "By accessing or using ReplyCleverly (the \"Service\"), you agree to be bound by these Terms of Service (\"Terms\"). If you do not agree to these Terms, you may not access or use the Service.",
      "If you are using the Service on behalf of an organization, you represent that you have authority to bind that organization to these Terms.",
    ],
  },
  {
    id: "use-of-service",
    title: "Use of the Service",
    paragraphs: [
      "ReplyCleverly provides an AI-powered customer communication platform that helps businesses manage conversations, automate replies, and operate support workflows across supported channels.",
      "We may update, modify, or discontinue features of the Service at any time. We will use reasonable efforts to provide notice of material changes when practicable.",
    ],
  },
  {
    id: "account-responsibilities",
    title: "Account Responsibilities",
    paragraphs: [
      "You are responsible for maintaining the confidentiality of your account credentials and for all activity that occurs under your account.",
      "You agree to provide accurate registration information and to keep your account information up to date.",
      "You must notify us promptly of any unauthorized access or suspected security incident related to your account.",
    ],
  },
  {
    id: "subscription-billing",
    title: "Subscription and Billing",
    paragraphs: [
      "Certain features of the Service may require a paid subscription. Fees, billing cycles, and plan details are described at the time of purchase or in your account settings.",
      "Unless otherwise stated, subscriptions renew automatically at the end of each billing period unless canceled before the renewal date.",
      "Refunds, if any, are handled according to the refund policy in effect at the time of purchase. We may change pricing with reasonable notice for future billing periods.",
    ],
  },
  {
    id: "acceptable-use",
    title: "Acceptable Use",
    paragraphs: [
      "You agree not to misuse the Service. Prohibited conduct includes, without limitation: violating applicable laws; infringing intellectual property or privacy rights; transmitting malware or spam; attempting unauthorized access to systems or data; harassing others; or using the Service to send unlawful, deceptive, or harmful content.",
      "We reserve the right to investigate and take appropriate action, including suspension or termination, for violations of these Terms or policies.",
    ],
  },
  {
    id: "intellectual-property",
    title: "Intellectual Property",
    paragraphs: [
      "ReplyCleverly and its licensors own all rights, title, and interest in the Service, including software, branding, documentation, and related materials, except for content you provide.",
      "You retain ownership of content you submit through the Service. You grant us a limited license to host, process, and display your content solely to operate and improve the Service.",
    ],
  },
  {
    id: "limitation-of-liability",
    title: "Limitation of Liability",
    paragraphs: [
      "To the maximum extent permitted by law, ReplyCleverly and its affiliates will not be liable for any indirect, incidental, special, consequential, or punitive damages, or for loss of profits, data, or goodwill arising from your use of the Service.",
      "Our total liability for any claim arising out of or relating to these Terms or the Service will not exceed the greater of (a) the amounts you paid to us for the Service in the twelve (12) months before the claim, or (b) one hundred U.S. dollars (USD $100), except where prohibited by law.",
      "Some jurisdictions do not allow certain limitations; in those cases, our liability is limited to the fullest extent permitted by applicable law.",
    ],
  },
  {
    id: "termination",
    title: "Termination",
    paragraphs: [
      "You may stop using the Service and cancel your account at any time, subject to any active subscription terms.",
      "We may suspend or terminate your access to the Service if you materially breach these Terms, if required by law, or if necessary to protect the Service, our users, or third parties.",
      "Upon termination, your right to use the Service ends. Provisions that by their nature should survive termination will remain in effect.",
    ],
  },
  {
    id: "changes",
    title: "Changes to Terms",
    paragraphs: [
      "We may update these Terms from time to time. When we make material changes, we will post the updated Terms on this page and update the \"Last updated\" date.",
      "Your continued use of the Service after changes become effective constitutes acceptance of the revised Terms, unless otherwise required by applicable law.",
    ],
  },
  {
    id: "contact",
    title: "Contact",
    paragraphs: [
      "If you have questions about these Terms, contact us at legal@replycleverly.com or through the support options available on our website.",
    ],
  },
];

export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    id: "information-collected",
    title: "Information We Collect",
    paragraphs: [
      "We collect information you provide directly, such as account details (name, email, organization), billing information, support requests, and content you submit through the Service.",
      "We automatically collect certain technical data when you use the Service, including device and browser information, IP address, usage logs, and performance diagnostics.",
      "If you connect third-party channels or integrations, we process data necessary to deliver those features according to your configuration.",
    ],
  },
  {
    id: "how-we-use",
    title: "How We Use Information",
    paragraphs: [
      "We use personal information to provide, maintain, and improve the Service; authenticate users; process transactions; communicate with you; enforce our policies; and comply with legal obligations.",
      "We may use aggregated or de-identified data for analytics, product development, and security monitoring, where permitted by law.",
    ],
  },
  {
    id: "cookies",
    title: "Cookies and Tracking",
    paragraphs: [
      "We use cookies and similar technologies to keep you signed in, remember preferences, measure usage, and improve performance.",
      "You can control cookies through your browser settings. Disabling certain cookies may affect Service functionality.",
    ],
  },
  {
    id: "data-sharing",
    title: "Data Sharing",
    paragraphs: [
      "We do not sell your personal information. We may share information with service providers who assist us in operating the Service (such as hosting, analytics, payment processing, and customer support), subject to contractual safeguards.",
      "We may disclose information if required by law, to protect rights and safety, or in connection with a merger, acquisition, or asset sale, with appropriate notice where required.",
    ],
  },
  {
    id: "data-security",
    title: "Data Security",
    paragraphs: [
      "We implement administrative, technical, and organizational measures designed to protect personal information against unauthorized access, loss, or misuse.",
      "No method of transmission or storage is completely secure. You are responsible for safeguarding your account credentials.",
    ],
  },
  {
    id: "data-retention",
    title: "Data Retention",
    paragraphs: [
      "We retain personal information for as long as needed to provide the Service, fulfill the purposes described in this policy, comply with legal obligations, resolve disputes, and enforce agreements.",
      "Retention periods may vary based on data type, account status, and applicable law.",
    ],
  },
  {
    id: "user-rights",
    title: "User Rights",
    paragraphs: [
      "Depending on your location, you may have rights to access, correct, delete, or export your personal information, and to object to or restrict certain processing.",
      "To exercise these rights, contact us at privacy@replycleverly.com. We may need to verify your identity before responding.",
    ],
  },
  {
    id: "third-party",
    title: "Third-Party Services",
    paragraphs: [
      "The Service may integrate with third-party platforms (such as messaging channels, identity providers, or analytics tools). Those services are governed by their own privacy policies.",
      "We are not responsible for the privacy practices of third parties you choose to connect to your account.",
    ],
  },
  {
    id: "international-transfers",
    title: "International Data Transfers",
    paragraphs: [
      "We may process and store information in countries other than where you are located. When we transfer data internationally, we use appropriate safeguards as required by applicable law.",
    ],
  },
  {
    id: "changes",
    title: "Changes to Privacy Policy",
    paragraphs: [
      "We may update this Privacy Policy from time to time. We will post the revised policy on this page and update the \"Last updated\" date.",
      "If changes are material, we will provide additional notice where required by law.",
    ],
  },
  {
    id: "contact",
    title: "Contact",
    paragraphs: [
      "For privacy-related questions or requests, contact us at privacy@replycleverly.com or through the support options available on our website.",
    ],
  },
];
