"use client";

import type { ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Renders a conversation message the way the customer's chat widget does
 * (public/widget/frame.html `renderRichContent`): GitHub-flavoured markdown plus
 * the AI's rich tokens, `[[cta:Label|URL]]` buttons and `[[card|k=v|…]]` offer
 * cards. Keep the token grammar and the card cap in sync with the widget.
 *
 * Safe by construction: react-markdown never renders raw HTML, link and image
 * URLs are restricted to http(s) (plus mailto/tel for links), and every card
 * value is rendered as text.
 */
const MAX_OFFER_CARDS = 3;
const RICH_TOKEN_RE = /\[\[(?:cta:([^|\]]+)\|([^\]]+)|card\|([^\]]+))\]\]/gi;

function safeHttpUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function safeLinkUrl(value: string | undefined): string {
  if (!value) return "";
  if (value.startsWith("#") || value.startsWith("/")) return value;
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:", "tel:"].includes(url.protocol)
      ? value
      : "";
  } catch {
    return "";
  }
}

type Tone = "in" | "out";

const markdownComponents: Components = {
  p: ({ children }) => <p className="[&:not(:first-child)]:mt-2">{children}</p>,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-2"
    >
      {children}
    </a>
  ),
  ul: ({ children }) => (
    <ul className="mt-2 list-disc space-y-1 pl-5">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mt-2 list-decimal space-y-1 pl-5">{children}</ol>
  ),
  h1: ({ children }) => <p className="mt-2 font-bold">{children}</p>,
  h2: ({ children }) => <p className="mt-2 font-bold">{children}</p>,
  h3: ({ children }) => <p className="mt-2 font-bold">{children}</p>,
  h4: ({ children }) => <p className="mt-2 font-bold">{children}</p>,
  blockquote: ({ children }) => (
    <blockquote className="mt-2 border-l-2 border-current/30 pl-3 opacity-90">
      {children}
    </blockquote>
  ),
  code: ({ children }) => (
    <code className="rounded bg-black/10 px-1 py-0.5 font-mono text-[0.85em]">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="mt-2 overflow-x-auto rounded-md bg-black/10 p-2 text-xs">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full border-collapse text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-current/20 px-2 py-1 text-left font-semibold">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border border-current/20 px-2 py-1">{children}</td>
  ),
  hr: () => <hr className="my-2 border-current/20" />,
  img: ({ src, alt }) => {
    const safe = typeof src === "string" ? safeHttpUrl(src) : null;
    if (!safe) return null;
    return (
      // eslint-disable-next-line @next/next/no-img-element -- arbitrary tenant-hosted URL
      <img
        src={safe}
        alt={alt ?? ""}
        loading="lazy"
        className="mt-2 max-h-52 max-w-full rounded-lg object-contain"
      />
    );
  },
};

function MarkdownBlock({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={markdownComponents}
      urlTransform={safeLinkUrl}
    >
      {text}
    </ReactMarkdown>
  );
}

function CtaButton({
  label,
  url,
  tone,
}: {
  label: string;
  url: string;
  tone: Tone;
}) {
  const safe = safeHttpUrl(url);
  if (!safe || !label) return null;
  return (
    <Button
      asChild
      size="sm"
      variant={tone === "out" ? "secondary" : "default"}
      className="mt-2"
    >
      <a href={safe} target="_blank" rel="noopener noreferrer">
        {label}
      </a>
    </Button>
  );
}

function parseCardFields(raw: string): Record<string, string> {
  const fields: Record<string, string> = {};
  raw.split("|").forEach((pair) => {
    const i = pair.indexOf("=");
    if (i > 0) fields[pair.slice(0, i).trim().toLowerCase()] = pair.slice(i + 1).trim();
  });
  return fields;
}

function OfferCard({ raw }: { raw: string }) {
  const f = parseCardFields(raw);
  const image = safeHttpUrl(f.image);
  const url = safeHttpUrl(f.url);
  return (
    <div className="mt-2.5 max-w-[280px] overflow-hidden rounded-[14px] border bg-card text-card-foreground">
      {image && (
        // eslint-disable-next-line @next/next/no-img-element -- arbitrary tenant-hosted URL
        <img
          src={image}
          alt=""
          loading="lazy"
          className="block max-h-40 w-full object-cover"
        />
      )}
      <div className="flex flex-col gap-1.5 p-3">
        {f.title && <div className="text-sm font-extrabold">{f.title}</div>}
        {f.subtitle && (
          <div className="text-xs text-muted-foreground">{f.subtitle}</div>
        )}
        {f.price && (
          <div className="text-sm font-extrabold text-primary">{f.price}</div>
        )}
        {f.desc && <div className="text-[13px] leading-normal">{f.desc}</div>}
        {f.btn && url && (
          <Button asChild size="sm" className="mt-1 self-start">
            <a href={url} target="_blank" rel="noopener noreferrer">
              {f.btn}
            </a>
          </Button>
        )}
        {f.tc && (
          <div className="mt-0.5 whitespace-pre-line text-[11px] leading-snug text-muted-foreground">
            {f.tc}
          </div>
        )}
      </div>
    </div>
  );
}

export function MessageContent({
  text,
  tone,
  className,
}: {
  text: string;
  /** "in" = customer bubble (card surface), "out" = bot/agent bubble (primary). */
  tone: Tone;
  className?: string;
}) {
  // Cards and buttons are bot content only: never parse the markup out of a
  // customer's own message (same rule as the widget's renderBubbleInner).
  if (tone === "in") {
    return (
      <div className={cn("break-words text-sm leading-[1.55]", className)}>
        <MarkdownBlock text={text} />
      </div>
    );
  }

  const parts: ReactNode[] = [];
  let last = 0;
  let cards = 0;
  let key = 0;
  RICH_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RICH_TOKEN_RE.exec(text))) {
    if (m.index > last) {
      parts.push(<MarkdownBlock key={key++} text={text.slice(last, m.index)} />);
    }
    if (m[1] !== undefined && m[2] !== undefined) {
      parts.push(
        <CtaButton key={key++} label={m[1].trim()} url={m[2].trim()} tone={tone} />,
      );
    } else if (m[3] !== undefined && cards < MAX_OFFER_CARDS) {
      parts.push(<OfferCard key={key++} raw={m[3]} />);
      cards += 1;
    }
    last = RICH_TOKEN_RE.lastIndex;
  }
  if (last < text.length) {
    parts.push(<MarkdownBlock key={key++} text={text.slice(last)} />);
  }

  return (
    <div className={cn("break-words text-sm leading-[1.55]", className)}>
      {parts}
    </div>
  );
}
