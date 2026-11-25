import {
  BarChart3,
  BookOpen,
  Bot,
  Calendar,
  Inbox,
  Languages,
  Megaphone,
  Sparkles,
  Webhook,
  type LucideIcon,
} from "lucide-react";

export const FAQ_ITEMS = [
  [
    "What is ReplyCleverly?",
    "ReplyCleverly is an AI-powered customer communication and customer service platform that unifies conversations, automates replies, manages customer support tickets, captures leads, and delivers real-time insights across every channel.",
  ],
  [
    "Do I need technical skills to use ReplyCleverly?",
    "No. ReplyCleverly is designed to be simple and easy to use. Businesses can connect their communication channels, configure their Knowledge Base, and start managing conversations without requiring technical expertise.",
  ],
  [
    "Which communication channels does ReplyCleverly support?",
    "ReplyCleverly supports Website Live Chat, Email, SMS, WhatsApp, Facebook, Instagram, TikTok, Telegram, Line, and Voice — with API integrations and webhooks on higher plans.",
  ],
  [
    "Does ReplyCleverly reply in different languages?",
    "Yes. ReplyCleverly automatically detects the language used by your customer and responds in the same language across 100+ languages.",
  ],
  [
    "Can I customize how the AI responds to customers?",
    "Yes. You control what information the AI collects, when it escalates to a human agent, and how responses are handled — all powered by your Knowledge Base.",
  ],
  [
    "Can ReplyCleverly handle a high volume of customer conversations?",
    "Yes. ReplyCleverly is built to scale and can handle large volumes of conversations simultaneously.",
  ],
] as const;

export const FEATURES: {
  title: string;
  description: string;
  icon: LucideIcon;
}[] = [
    {
      title: "Omnichannel Inbox",
      description:
        "Manage customer conversations across voice, messaging, and social channels from one unified inbox.",
      icon: Inbox,
    },
    {
      title: "AI Live Replies 24/7",
      description:
        "AI-powered replies trained on your business knowledge for fast, accurate, and consistent customer communication.",
      icon: Bot,
    },
    {
      title: "Real-Time Analytics",
      description:
        "Track conversations, customer satisfaction, lead activity, and performance insights in real time.",
      icon: BarChart3,
    },
    {
      title: "AI Smart Assist",
      description:
        "Define how AI communicates, what information to collect, and when to escalate conversations.",
      icon: Sparkles,
    },
    {
      title: "AI Knowledge Engine",
      description:
        "Train AI using FAQs, policies, PDFs, images, links, and business documents for accurate responses.",
      icon: BookOpen,
    },
    {
      title: "Bookings and Reservations",
      description:
        "Guide customers toward bookings, reservations, purchases, or actions using intelligent AI-driven conversations.",
      icon: Calendar,
    },
    {
      title: "Multilingual Language Support",
      description:
        "Automatically detect and respond in 100+ languages across voice and messaging channels.",
      icon: Languages,
    },
    {
      title: "Marketing Campaigns",
      description:
        "Send SMS and WhatsApp campaigns with offers, coupons, and promotions that drive purchases.",
      icon: Megaphone,
    },
    {
      title: "API and Webhooks",
      description:
        "Connect ReplyCleverly with CRM, ERP, POS, websites, and third-party systems using APIs and real-time webhooks.",
      icon: Webhook,
    },
  ];

export type MetricCard = {
  value: string;
  label?: string;
  highlight?: boolean;
  banner?: boolean;
};

export const METRICS: MetricCard[] = [
  { value: "10+", label: "Channels supported", highlight: true },
  { value: "100+", label: "Languages" },
  { value: "Industry\nTrained AI" },
  { value: "24/7", label: "AI Coverage" },
  { value: "98%", label: "CSAT Improvement" },
  { value: "80%", label: "Reduced Manual Work" },
  { value: "One AI. One Voice. Every Conversation.", banner: true },
];

export const DIFF_WITHOUT = [
  "Customer messages go unanswered after hours, on weekends and during busy periods.",
  "Your team spends hours each day answering the same repetitive questions manually.",
  "Customers wait hours for a reply and move on to a competitor before you respond.",
  "Bookings, leads and enquiries are missed because no one is available to respond in time.",
  "Scaling your business means hiring more support staff and increasing overhead costs.",
  "Conversations are scattered across WhatsApp, email, Instagram and SMS with no central view.",
] as const;

export const DIFF_WITH = [
  "Every customer message receives an instant, accurate reply, 24 hours a day, 7 days a week.",
  "Your team is freed from repetitive questions and can focus on tasks that need human attention.",
  "Average response time under 3 seconds. Customers feel heard before they look elsewhere.",
  "Bookings are confirmed, leads are captured and enquiries are handled while your team sleeps.",
  "Handle 10x the conversation volume with your existing team. Scale without adding headcount.",
  "All channels unified into one inbox. Full conversation history, analytics and insights in one place.",
] as const;

export const CLIENTS = [
  "🏨 Grandview Hotels",
  "🛍️ NovaMart",
  "🍕 Crust & Co.",
  "🏋️ PeakFit Studio",
  "✈️ SkyWander Travel",
  "💊 MediCare Clinic",
  "🚗 DriveEdge Auto",
  "🎓 BrightPath Academy",
  "🏦 ClearVest Finance",
  "📦 SwiftRoute Logistics",
  "💻 Orbitly SaaS",
  "🏠 HomeNest Realty",
] as const;

export const REVIEWS = [
  {
    quote:
      "ReplyCleverly cut our response time from hours to seconds. Our customers can't believe how fast we are now — and we haven't added a single extra staff member.",
    name: "Sarah R.",
    role: "Operations Director, Retail",
    initials: "SR",
  },
  {
    quote:
      "We handle three restaurant locations from one dashboard. WhatsApp reservations, Instagram DMs, and our website chat — all automated.",
    name: "Marco K.",
    role: "Owner, Hospitality Group",
    initials: "MK",
  },
  {
    quote:
      "The AI handles 80% of our patient enquiries automatically. It books consultations and escalates only when a human is truly needed.",
    name: "Dr. Dana L.",
    role: "Clinic Manager, Healthcare",
    initials: "DL",
  },
  {
    quote:
      "Our lead capture went up 40% in the first month. The AI qualifies enquiries on WhatsApp and SMS 24/7.",
    name: "James T.",
    role: "Sales Lead, Real Estate",
    initials: "JT",
  },
  {
    quote:
      "Setup was shockingly simple. We were live on WhatsApp, Instagram, and our site in under an hour.",
    name: "Aisha L.",
    role: "Founder, E-commerce",
    initials: "AL",
  },
  {
    quote:
      "We scaled from 1 to 5 businesses on the Growth plan without any headaches. Each brand has its own channels and AI personality.",
    name: "Ryan N.",
    role: "Agency Owner",
    initials: "RN",
  },
] as const;

export const CHAT_CHANNELS = [
  "WhatsApp",
  "Instagram",
  "Messenger",
  "Email",
  "Website",
] as const;

export const CHAT_MESSAGES: Record<
  string,
  { user: string; ai: string; image?: string }[]
> = {
  WhatsApp: [
    {
      user: "Hi! Do you have availability for 4 guests this Friday at 7pm?",
      ai: "Yes! We have a table for 4 available Friday at 7:00 PM. Shall I confirm the booking for you?",
    },
    {
      user: "Perfect, please book it under Marco.",
      ai: "Done! Your table for 4 is confirmed Friday 7:00 PM under Marco. See you then! 🎉",
    },
  ],
  Instagram: [
    {
      user: "Love this dress! Is it available in size M?",
      ai: "Yes! Size M is in stock. Want me to reserve it for 24 hours while you decide?",
    },
    {
      user: "Yes please!",
      ai: "Reserved for you! Use code INSTA10 for 10% off at checkout. Link in bio →",
    },
  ],
  Messenger: [
    {
      user: "What's your return policy?",
      ai: "You have 30 days for a full refund on unused items. Need help starting a return?",
    },
  ],
  Email: [
    {
      user: "I'd like to schedule a demo for our team next week.",
      ai: "Happy to help! I have slots Tuesday 2pm or Thursday 10am. Which works best?",
    },
  ],
  Website: [
    {
      user: "How much does the Growth plan cost?",
      ai: "Growth starts at $99/month with 2,000 AI credits. Want a full feature breakdown?",
    },
  ],
};
