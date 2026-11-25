import { RC_THEME_COOKIE } from "@/lib/theme/theme-cookie";

export function ThemeInitScript() {
  const script = `
(function () {
  try {
    var match = document.cookie.match(/(?:^|; )${RC_THEME_COOKIE}=([^;]*)/);
    var theme = match ? decodeURIComponent(match[1]) : "system";
    var prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    var resolved = theme === "dark" || (theme === "system" && prefersDark) ? "dark" : "light";
    var root = document.documentElement;
    if (resolved === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  } catch (e) {}
})();
`;

  return (
    <script
      dangerouslySetInnerHTML={{ __html: script }}
      suppressHydrationWarning
    />
  );
}
