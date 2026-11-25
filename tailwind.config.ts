import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

/**
 * A themeable colour that also survives an opacity modifier.
 *
 * Tailwind v3 implements `bg-x/50` by injecting alpha into the colour it was
 * given — which it can only do for a literal, not for a `var()` holding a hex.
 * A plain `"var(--primary)"` therefore renders `bg-primary` correctly and every
 * `bg-primary/10` as FULLY TRANSPARENT, silently: no build error, no warning,
 * just an element with no background. That had ~200 call sites across the app
 * (avatars, badges, progress tracks, focus rings, and the hover state of every
 * primary and destructive button).
 *
 * `color-mix` does the blend in the browser instead, so the CSS variables stay
 * the single source of truth and keep working with the raw CSS in globals.css
 * that reads them directly. The alternative — parallel `--x-rgb` channel
 * triplets — would mean maintaining every colour twice across the four
 * light/dark blocks, which is exactly how the two drift apart.
 */
function themeColor(variable: string): string {
  const resolve = ({ opacityValue }: { opacityValue?: string }) =>
    opacityValue === undefined
      ? `var(${variable})`
      : `color-mix(in srgb, var(${variable}) calc(${opacityValue} * 100%), transparent)`;

  // Tailwind resolves a function colour at build time and hands it the
  // requested opacity, but its shipped types declare colours as plain strings
  // (`colors: ResolvableTo<RecursiveKeyValuePair>`, V = string). The cast is
  // the type system catching up with the runtime, not a shortcut around it.
  return resolve as unknown as string;
}

export default {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-dm-sans)", "system-ui", "sans-serif"],
        display: ["var(--font-bricolage)", "system-ui", "sans-serif"],
      },
      colors: {
        // Literal hex (kept in sync with the static --rc-* vars in globals.css)
        // so /opacity modifiers work — Tailwind v3 cannot alpha-inject var().
        rc: {
          navy: "#0f1f3d",
          "navy-light": "#1e3560",
          yellow: "#1a35d8",
          "yellow-light": "#3b6ef5",
          "off-white": "#f8fafc",
          "gray-100": "#e5e7eb",
          "gray-400": "#6b7280",
          "gray-600": "#4b5563",
          green: "#16a34a",
          footer: "#070e1c",
        },
        brand: {
          50: "#eef3fe",
          100: "#d8e3fc",
          200: "#b1c7f9",
          300: "#3b6ef5",
          400: "#1a35d8",
          500: "#0238b8",
          600: "#022f99",
          700: "#02277f",
          800: "#021e63",
          900: "#01173f",
        },
        slate: {
          950: "#020617",
          900: "#0f172a",
          800: "#1e293b",
          700: "#334155",
          600: "#475569",
          500: "#64748b",
          400: "#94a3b8",
          300: "#cbd5e1",
        },
        surface: {
          body: themeColor("--bg-body"),
          app: themeColor("--bg-app"),
          sidebar: themeColor("--bg-sidebar"),
          panel: themeColor("--bg-panel"),
          elevated: themeColor("--bg-elevated"),
          input: themeColor("--bg-input"),
          hover: themeColor("--bg-hover"),
          active: themeColor("--bg-active"),
        },
        content: {
          primary: themeColor("--text-primary"),
          body: themeColor("--text-body"),
          medium: themeColor("--text-medium"),
          muted: themeColor("--text-muted"),
          dim: themeColor("--text-dim"),
        },
        background: themeColor("--background"),
        foreground: themeColor("--foreground"),
        card: {
          DEFAULT: themeColor("--card"),
          foreground: themeColor("--card-foreground"),
        },
        popover: {
          DEFAULT: themeColor("--popover"),
          foreground: themeColor("--popover-foreground"),
        },
        primary: {
          DEFAULT: themeColor("--primary"),
          foreground: themeColor("--primary-foreground"),
        },
        secondary: {
          DEFAULT: themeColor("--secondary"),
          foreground: themeColor("--secondary-foreground"),
        },
        muted: {
          DEFAULT: themeColor("--muted"),
          foreground: themeColor("--muted-foreground"),
        },
        accent: {
          DEFAULT: themeColor("--accent-color"),
          foreground: themeColor("--accent-foreground"),
        },
        destructive: {
          DEFAULT: themeColor("--destructive"),
          foreground: themeColor("--destructive-foreground"),
        },
        border: themeColor("--border"),
        input: themeColor("--input"),
        ring: themeColor("--ring"),
        success: themeColor("--success"),
        danger: themeColor("--danger"),
        chart: {
          "1": themeColor("--chart-1"),
          "2": themeColor("--chart-2"),
          "3": themeColor("--chart-3"),
          "4": themeColor("--chart-4"),
          "5": themeColor("--chart-5"),
        },
        sidebar: {
          DEFAULT: themeColor("--sidebar"),
          foreground: themeColor("--sidebar-foreground"),
          primary: themeColor("--sidebar-primary"),
          "primary-foreground": themeColor("--sidebar-primary-foreground"),
          accent: themeColor("--sidebar-accent"),
          "accent-foreground": themeColor("--sidebar-accent-foreground"),
          border: themeColor("--sidebar-border"),
          ring: themeColor("--sidebar-ring"),
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      boxShadow: {
        dashboard: "var(--shadow)",
      },
    },
  },
  plugins: [tailwindcssAnimate],
} satisfies Config;
