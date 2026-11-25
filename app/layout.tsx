import type { Metadata } from "next";
import { Bricolage_Grotesque, DM_Sans } from "next/font/google";
import NextTopLoader from "nextjs-toploader";
import { Toaster } from "@/components/ui/sonner";
import { GoogleAnalytics } from "@/components/analytics/google-analytics";
import { MicrosoftClarity } from "@/components/analytics/microsoft-clarity";
import { AppThemeProvider } from "@/components/theme/app-theme-provider";
import { ThemeInitScript } from "@/components/theme/theme-init-script";
import "./globals.css";

// Default URL
const defaultUrl = process.env.VERCEL_URL
  ? `https://${process.env.VERCEL_URL}`
  : "http://localhost:3000";

// TODO: Update Opengraph details
export const metadata: Metadata = {
  metadataBase: new URL(defaultUrl),
  title: "ReplyCleverly – Customer Communication Platform",
  description:
    "AI-powered customer communication platform that unifies conversations, automates replies, and delivers real-time insights across every channel.",
};

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  display: "swap",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
});

const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  display: "swap",
  subsets: ["latin"],
  weight: ["400", "600", "700", "800"],
});

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ThemeInitScript />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,400;12..96,600;12..96,700;12..96,800&family=Open+Sans:ital,wdth,wght@0,75..100,300..800;1,75..100,300..800&display=swap"
          rel="stylesheet"
        />
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.10.0/dist/tabler-icons.min.css"
        />
      </head>
      <body
        className={`${dmSans.variable} ${bricolage.variable} antialiased`}
      >
        <AppThemeProvider initialTheme="system">
          <NextTopLoader
            color="#1a35d8"
            height={3}
            showSpinner={false}
            shadow="0 0 10px #1a35d8, 0 0 5px #1a35d8"
          />
          {children}
          <Toaster richColors={true} duration={3 * 1000} />
        </AppThemeProvider>
        <GoogleAnalytics />
        <MicrosoftClarity />
      </body>
    </html>
  );
}
