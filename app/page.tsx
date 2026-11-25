import { redirect } from "next/navigation";

/**
 * app.replycleverly.com is the product, not a marketing site. Its root sends
 * visitors straight into the dashboard; the (dashboard) layout bounces
 * unauthenticated users to /auth/login. The public marketing site (light theme)
 * lives on replycleverly.com — we no longer render a second landing page here.
 */
export default function Home() {
  redirect("/dashboard");
}
