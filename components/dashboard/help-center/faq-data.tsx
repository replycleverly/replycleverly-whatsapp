import type { ReactNode } from "react";

export type HelpCategory =
  | "getting-started"
  | "billing"
  | "ai"
  | "integrations"
  | "account";

export type FaqItem = {
  /** Plain-text question (also used for search). */
  question: string;
  /** Rendered answer markup. */
  answer: ReactNode;
  /** Plain-text answer (used for search matching). */
  answerText: string;
};

export type FaqSection = {
  category: HelpCategory;
  title: string;
  icon: string;
  items: FaqItem[];
};

export const FAQ_SECTIONS: FaqSection[] = [
  {
    category: "getting-started",
    title: "Getting Started",
    icon: "ti-rocket",
    items: [
      {
        question: "What is ReplyCleverly and how does it work?",
        answer: (
          <>
            <p>
              ReplyCleverly is an AI-powered omnichannel customer communication
              platform. It lets you manage all your customer conversations — from
              WhatsApp, Instagram, Messenger, Email, and your website — in one
              unified inbox.
            </p>
            <p>
              The AI analyses every incoming message and generates instant,
              on-brand replies 24/7. You can train it using your own FAQs,
              documents, pricing, and policies through the Knowledge Base so
              responses are always accurate and relevant to your business.
            </p>
          </>
        ),
        answerText:
          "ReplyCleverly is an AI-powered omnichannel customer communication platform. It lets you manage all your customer conversations — from WhatsApp, Instagram, Messenger, Email, and your website — in one unified inbox. The AI analyses every incoming message and generates instant, on-brand replies 24/7. You can train it using your own FAQs, documents, pricing, and policies through the Knowledge Base so responses are always accurate and relevant to your business.",
      },
      {
        question: "How do I set up my AI agent for the first time?",
        answer: (
          <>
            <p>Setting up your AI agent takes just a few minutes:</p>
            <ol>
              <li>
                Go to <strong>Customer Service</strong> in the sidebar and open
                the <strong>Setup Wizard</strong>.
              </li>
              <li>
                Fill in your <strong>Business Profile</strong> — name, industry,
                hours, and tone of voice.
              </li>
              <li>
                Add your content in the <strong>Knowledge Base</strong> — paste
                text, upload documents, or add website URLs.
              </li>
              <li>
                Configure <strong>AI Behaviour</strong> — response style,
                escalation rules, and language preferences.
              </li>
              <li>
                Connect your channels in <strong>Integrations</strong>.
              </li>
              <li>
                Go live from the <strong>Deployment</strong> step.
              </li>
            </ol>
          </>
        ),
        answerText:
          "Setting up your AI agent takes just a few minutes: Go to Customer Service in the sidebar and open the Setup Wizard. Fill in your Business Profile — name, industry, hours, and tone of voice. Add your content in the Knowledge Base — paste text, upload documents, or add website URLs. Configure AI Behaviour — response style, escalation rules, and language preferences. Connect your channels in Integrations. Go live from the Deployment step.",
      },
      {
        question: "Do I need a credit card to get started?",
        answer: (
          <p>
            No credit card is required. You can sign up and start using
            ReplyCleverly on the <strong>Starter Plan</strong> which includes
            10,000 AI credits. You only need to add payment details when you
            choose to upgrade to a higher plan.
          </p>
        ),
        answerText:
          "No credit card is required. You can sign up and start using ReplyCleverly on the Starter Plan which includes 10,000 AI credits. You only need to add payment details when you choose to upgrade to a higher plan.",
      },
      {
        question: "How long does it take to deploy the AI agent?",
        answer: (
          <p>
            Most businesses are live within <strong>15–30 minutes</strong>. The
            setup wizard guides you step-by-step through business profile,
            knowledge base, AI configuration, channel connections, and
            deployment. The AI starts learning from your content immediately and
            can begin responding to customers as soon as you go live.
          </p>
        ),
        answerText:
          "Most businesses are live within 15–30 minutes. The setup wizard guides you step-by-step through business profile, knowledge base, AI configuration, channel connections, and deployment. The AI starts learning from your content immediately and can begin responding to customers as soon as you go live.",
      },
      {
        question: "What channels does ReplyCleverly support?",
        answer: (
          <>
            <p>
              ReplyCleverly currently supports <strong>8 channels</strong>:
            </p>
            <ul>
              <li>WhatsApp Business</li>
              <li>Instagram Direct Messages</li>
              <li>Facebook Messenger</li>
              <li>Email</li>
              <li>Website Chat Widget</li>
              <li>Telegram</li>
              <li>SMS</li>
              <li>Voice (via integration)</li>
            </ul>
            <p>
              All channels are managed from one unified inbox — no switching
              between apps.
            </p>
          </>
        ),
        answerText:
          "ReplyCleverly currently supports 8 channels: WhatsApp Business Instagram Direct Messages Facebook Messenger Email Website Chat Widget Telegram SMS Voice (via integration) All channels are managed from one unified inbox — no switching between apps.",
      },
    ],
  },
  {
    category: "billing",
    title: "Billing & Plans",
    icon: "ti-credit-card",
    items: [
      {
        question: "What is the Free Plan and what does it include?",
        answer: (
          <>
            <p>
              The <strong>Starter Plan</strong> includes:
            </p>
            <ul>
              <li>10,000 AI credits</li>
              <li>Access to the unified inbox</li>
              <li>1 connected channel</li>
              <li>Basic knowledge base (text &amp; FAQ)</li>
              <li>Standard AI response speed</li>
            </ul>
            <p>No credit card required. Credits reset on the 1st of every month.</p>
          </>
        ),
        answerText:
          "The Starter Plan includes: 10,000 AI credits Access to the unified inbox 1 connected channel Basic knowledge base (text & FAQ) Standard AI response speed No credit card required. Credits reset on the 1st of every month.",
      },
      {
        question: "What counts as an AI credit?",
        answer: (
          <p>
            One AI credit is consumed each time the AI generates a reply to a
            customer message. Credits are <strong>not</strong> consumed for
            manual replies sent by your team, incoming messages, or system
            notifications. Each AI-generated response — regardless of length —
            counts as one credit.
          </p>
        ),
        answerText:
          "One AI credit is consumed each time the AI generates a reply to a customer message. Credits are not consumed for manual replies sent by your team, incoming messages, or system notifications. Each AI-generated response — regardless of length — counts as one credit.",
      },
      {
        question: "What are Booster Credits?",
        answer: (
          <>
            <p>
              <strong>Booster Credits</strong> are an add-on pack you can
              purchase separately to extend your AI capacity beyond the 10,000
              credits included in your Starter Plan. They are ideal for
              high-traffic periods — campaigns, seasonal sales, or product
              launches — where you expect higher conversation volumes.
            </p>
            <p>
              To purchase Booster Credits, click <strong>Unlock Booster</strong>{" "}
              in the sidebar or contact our support team. Booster Credits are
              activated manually and applied to your account immediately after
              purchase.
            </p>
          </>
        ),
        answerText:
          "Booster Credits are an add-on pack you can purchase separately to extend your AI capacity beyond the 10,000 credits included in your Starter Plan. They are ideal for high-traffic periods — campaigns, seasonal sales, or product launches — where you expect higher conversation volumes. To purchase Booster Credits, click Unlock Booster in the sidebar or contact our support team. Booster Credits are activated manually and applied to your account immediately after purchase.",
      },
      {
        question: "What happens when I run out of AI credits?",
        answer: (
          <p>
            When your 10,000 AI credits are exhausted, the AI will stop
            generating automatic replies. Incoming messages will still arrive and
            be visible in your inbox — your team can continue responding manually.
            To restore AI responses, purchase <strong>Booster Credits</strong>{" "}
            from the sidebar (click <em>Unlock Booster</em>) and they will be
            applied to your account immediately.
          </p>
        ),
        answerText:
          "When your 10,000 AI credits are exhausted, the AI will stop generating automatic replies. Incoming messages will still arrive and be visible in your inbox — your team can continue responding manually. To restore AI responses, purchase Booster Credits from the sidebar (click Unlock Booster) and they will be applied to your account immediately.",
      },
      {
        question: "Can I upgrade or downgrade my plan at any time?",
        answer: (
          <p>
            Yes. You can upgrade your plan at any time and the new allowances take
            effect immediately. Downgrading takes effect at the start of your next
            billing cycle so you retain full access until then. To manage your
            plan, click <strong>Upgrade Plan</strong> in the sidebar or go to{" "}
            <strong>Settings → Billing</strong>.
          </p>
        ),
        answerText:
          "Yes. You can upgrade your plan at any time and the new allowances take effect immediately. Downgrading takes effect at the start of your next billing cycle so you retain full access until then. To manage your plan, click Upgrade Plan in the sidebar or go to Settings → Billing.",
      },
    ],
  },
  {
    category: "ai",
    title: "AI & Knowledge Base",
    icon: "ti-cpu",
    items: [
      {
        question: "How do I train the AI with my business information?",
        answer: (
          <>
            <p>
              You can train the AI in four ways from the{" "}
              <strong>Knowledge Base</strong> tab in the Setup Wizard:
            </p>
            <ul>
              <li>
                <strong>Text</strong> — Paste any business information, policies,
                pricing, or instructions directly.
              </li>
              <li>
                <strong>Documents</strong> — Upload PDFs, Word docs, spreadsheets,
                and other files.
              </li>
              <li>
                <strong>URLs</strong> — Add your website or help centre URLs for
                the AI to scan and learn from.
              </li>
              <li>
                <strong>FAQs</strong> — Add individual question-and-answer pairs
                for precise control.
              </li>
            </ul>
            <p>
              Changes take effect within seconds — the AI immediately uses updated
              content in its responses.
            </p>
          </>
        ),
        answerText:
          "You can train the AI in four ways from the Knowledge Base tab in the Setup Wizard: Text — Paste any business information, policies, pricing, or instructions directly. Documents — Upload PDFs, Word docs, spreadsheets, and other files. URLs — Add your website or help centre URLs for the AI to scan and learn from. FAQs — Add individual question-and-answer pairs for precise control. Changes take effect within seconds — the AI immediately uses updated content in its responses.",
      },
      {
        question: "What languages does the AI support?",
        answer: (
          <p>
            ReplyCleverly supports <strong>100+ languages</strong> with automatic
            language detection. The AI detects the language of each incoming
            message and responds in the same language — even if your knowledge
            base is written in a different language. You can also lock the AI to
            specific languages from the AI Behaviour settings.
          </p>
        ),
        answerText:
          "ReplyCleverly supports 100+ languages with automatic language detection. The AI detects the language of each incoming message and responds in the same language — even if your knowledge base is written in a different language. You can also lock the AI to specific languages from the AI Behaviour settings.",
      },
      {
        question: "How fast does the AI respond to customers?",
        answer: (
          <p>
            The average AI response time is <strong>0.3 seconds</strong>.
            Responses are generated and delivered almost instantly after a
            customer message is received, regardless of the channel. This 24/7
            availability means your customers never wait, even outside business
            hours.
          </p>
        ),
        answerText:
          "The average AI response time is 0.3 seconds. Responses are generated and delivered almost instantly after a customer message is received, regardless of the channel. This 24/7 availability means your customers never wait, even outside business hours.",
      },
      {
        question: "Can I control the AI's tone and personality?",
        answer: (
          <>
            <p>
              Yes. In the <strong>AI Behaviour</strong> step of the setup wizard
              you can configure:
            </p>
            <ul>
              <li>Tone of voice (formal, friendly, casual, professional)</li>
              <li>Response length preferences</li>
              <li>Escalation rules (when to hand off to a human agent)</li>
              <li>Topics the AI should avoid or always refer to a human</li>
              <li>Custom greeting and sign-off templates</li>
            </ul>
          </>
        ),
        answerText:
          "Yes. In the AI Behaviour step of the setup wizard you can configure: Tone of voice (formal, friendly, casual, professional) Response length preferences Escalation rules (when to hand off to a human agent) Topics the AI should avoid or always refer to a human Custom greeting and sign-off templates",
      },
      {
        question: "Will the AI answer questions it hasn't been trained on?",
        answer: (
          <p>
            The AI uses your knowledge base as its primary source. For questions
            outside that scope, it will either provide a general helpful response
            or — if you have configured escalation rules — transfer the
            conversation to a human agent. It will not fabricate business-specific
            information it has not been trained on. We recommend keeping your
            knowledge base updated for the most accurate responses.
          </p>
        ),
        answerText:
          "The AI uses your knowledge base as its primary source. For questions outside that scope, it will either provide a general helpful response or — if you have configured escalation rules — transfer the conversation to a human agent. It will not fabricate business-specific information it hasn't been trained on. We recommend keeping your knowledge base updated for the most accurate responses.",
      },
    ],
  },
  {
    category: "integrations",
    title: "Integrations",
    icon: "ti-plug",
    items: [
      {
        question: "How do I connect WhatsApp Business?",
        answer: (
          <>
            <p>To connect WhatsApp Business:</p>
            <ol>
              <li>
                Go to <strong>Integrations</strong> in the sidebar.
              </li>
              <li>
                Click <strong>Connect</strong> next to WhatsApp Business.
              </li>
              <li>
                You will need a <strong>Meta Business Account</strong> and a{" "}
                <strong>WhatsApp Business API</strong> number.
              </li>
              <li>Follow the OAuth flow to authorise the connection.</li>
              <li>
                Once connected, all WhatsApp messages will appear in your unified
                inbox.
              </li>
            </ol>
            <p>
              If you do not yet have a WhatsApp Business API number, our team can
              assist you — raise a support ticket and we will guide you through the
              process.
            </p>
          </>
        ),
        answerText:
          "To connect WhatsApp Business: Go to Integrations in the sidebar. Click Connect next to WhatsApp Business. You will need a Meta Business Account and a WhatsApp Business API number. Follow the OAuth flow to authorise the connection. Once connected, all WhatsApp messages will appear in your unified inbox. If you do not yet have a WhatsApp Business API number, our team can assist you — raise a support ticket and we will guide you through the process.",
      },
      {
        question: "Can I connect multiple Instagram or Facebook pages?",
        answer: (
          <p>
            Yes. You can connect multiple Instagram accounts and Facebook Pages,
            each managed separately within your unified inbox. Each connected
            account appears as its own channel, and you can apply different AI
            configurations per channel if needed. The number of channels available
            depends on your plan.
          </p>
        ),
        answerText:
          "Yes. You can connect multiple Instagram accounts and Facebook Pages, each managed separately within your unified inbox. Each connected account appears as its own channel, and you can apply different AI configurations per channel if needed. The number of channels available depends on your plan.",
      },
      {
        question: "How do I add the live chat widget to my website?",
        answer: (
          <>
            <p>
              After completing the setup wizard, go to the{" "}
              <strong>Deployment</strong> step. You will find a small JavaScript
              snippet to copy. Paste it just before the closing{" "}
              <code>&lt;/body&gt;</code> tag of your website. The chat widget will
              appear immediately — no developer required for standard websites.
            </p>
            <p>
              For CMS platforms like WordPress or Shopify, install the
              ReplyCleverly plugin from the respective app store for a no-code
              setup.
            </p>
          </>
        ),
        answerText:
          "After completing the setup wizard, go to the Deployment step. You will find a small JavaScript snippet to copy. Paste it just before the closing </body> tag of your website. The chat widget will appear immediately — no developer required for standard websites. For CMS platforms like WordPress or Shopify, install the ReplyCleverly plugin from the respective app store for a no-code setup.",
      },
      {
        question: "Do you integrate with CRM or e-commerce platforms?",
        answer: (
          <p>
            ReplyCleverly offers integrations with popular platforms including
            Shopify, WooCommerce, HubSpot, and Zapier (which connects to 5,000+
            apps). Native CRM integrations are available on Growth and Enterprise
            plans. For custom integrations, our REST API allows full programmatic
            access to conversations, contacts, and analytics.
          </p>
        ),
        answerText:
          "ReplyCleverly offers integrations with popular platforms including Shopify, WooCommerce, HubSpot, and Zapier (which connects to 5,000+ apps). Native CRM integrations are available on Growth and Enterprise plans. For custom integrations, our REST API allows full programmatic access to conversations, contacts, and analytics.",
      },
    ],
  },
  {
    category: "account",
    title: "Account & Security",
    icon: "ti-shield-lock",
    items: [
      {
        question: "How do I add team members to my account?",
        answer: (
          <p>
            Go to <strong>Settings → Team</strong> and click{" "}
            <strong>Invite Member</strong>. Enter their email address and assign a
            role (Admin, Agent, or Viewer). They will receive an invitation email
            with instructions to join your workspace. The number of team seats
            available depends on your plan.
          </p>
        ),
        answerText:
          "Go to Settings → Team and click Invite Member. Enter their email address and assign a role (Admin, Agent, or Viewer). They will receive an invitation email with instructions to join your workspace. The number of team seats available depends on your plan.",
      },
      {
        question: "Is my customer data secure?",
        answer: (
          <>
            <p>Yes. ReplyCleverly takes data security seriously:</p>
            <ul>
              <li>
                All data is encrypted in transit (TLS 1.2+) and at rest (AES-256).
              </li>
              <li>
                We are GDPR compliant — your data is never sold or shared with
                third parties.
              </li>
              <li>
                Access controls ensure only authorised team members can view
                conversations.
              </li>
              <li>
                Regular security audits and penetration testing are performed.
              </li>
            </ul>
          </>
        ),
        answerText:
          "Yes. ReplyCleverly takes data security seriously: All data is encrypted in transit (TLS 1.2+) and at rest (AES-256). We are GDPR compliant — your data is never sold or shared with third parties. Access controls ensure only authorised team members can view conversations. Regular security audits and penetration testing are performed.",
      },
      {
        question: "How do I reset my password?",
        answer: (
          <p>
            Click <strong>Forgot Password</strong> on the login page and enter
            your registered email address. You will receive a reset link within a
            few minutes. If you do not receive it, check your spam folder. You can
            also change your password from{" "}
            <strong>Settings → Account → Security</strong> when logged in.
          </p>
        ),
        answerText:
          "Click Forgot Password on the login page and enter your registered email address. You will receive a reset link within a few minutes. If you do not receive it, check your spam folder. You can also change your password from Settings → Account → Security when logged in.",
      },
      {
        question: "Can I export or delete my data?",
        answer: (
          <p>
            Yes. You can export your contacts and conversation history from the{" "}
            <strong>Contacts</strong> page at any time (CSV or Excel). To request a
            full data export or account deletion, raise a support ticket and our
            team will process your request within 72 hours in accordance with
            GDPR.
          </p>
        ),
        answerText:
          "Yes. You can export your contacts and conversation history from the Contacts page at any time (CSV or Excel). To request a full data export or account deletion, raise a support ticket and our team will process your request within 72 hours in accordance with GDPR.",
      },
      {
        question: "How do I cancel my subscription?",
        answer: (
          <p>
            You can cancel your subscription at any time from{" "}
            <strong>Settings → Billing → Manage Subscription</strong>. Your plan
            will remain active until the end of the current billing period. After
            cancellation, your account reverts to the Starter Plan (10,000 AI
            credits). No data is deleted — you retain access to your contacts and
            history.
          </p>
        ),
        answerText:
          "You can cancel your subscription at any time from Settings → Billing → Manage Subscription. Your plan will remain active until the end of the current billing period. After cancellation, your account reverts to the Starter Plan (10,000 AI credits). No data is deleted — you retain access to your contacts and history.",
      },
    ],
  },
];

export const HELP_CATEGORIES: { id: HelpCategory | "all"; label: string; icon: string }[] =
  [
    { id: "all", label: "All Topics", icon: "ti-layout-grid" },
    { id: "getting-started", label: "Getting Started", icon: "ti-rocket" },
    { id: "billing", label: "Billing & Plans", icon: "ti-credit-card" },
    { id: "ai", label: "AI & Knowledge Base", icon: "ti-cpu" },
    { id: "integrations", label: "Integrations", icon: "ti-plug" },
    { id: "account", label: "Account & Security", icon: "ti-shield-lock" },
  ];
