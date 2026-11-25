/**
 * WhatsApp text formatting -> styled segments, for the live template preview. PURE (no imports).
 *
 *   *bold*   _italic_   ~strikethrough~   ```monospace```
 *
 * WhatsApp only formats when the marker sits right against the text (no space inside the markers)
 * and starts a word. Anything that doesn't match stays as plain text, exactly as WhatsApp shows it.
 */

export type WaSegment = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  mono?: boolean;
};

const MARKS: Record<string, "bold" | "italic" | "strike"> = { "*": "bold", _: "italic", "~": "strike" };

function isWordChar(ch: string | undefined): boolean {
  return !!ch && /[\p{L}\p{N}]/u.test(ch);
}

function parseInline(text: string, flags: Omit<WaSegment, "text">): WaSegment[] {
  const out: WaSegment[] = [];
  let buf = "";
  const flush = () => {
    if (buf) out.push({ text: buf, ...flags });
    buf = "";
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const style = MARKS[ch];
    if (style && !isWordChar(text[i - 1]) && text[i + 1] !== undefined && !/\s/.test(text[i + 1]) && text[i + 1] !== ch) {
      // find the closing marker: right after a non-space, not inside a word
      let j = text.indexOf(ch, i + 1);
      let close = -1;
      while (j !== -1) {
        if (!/\s/.test(text[j - 1]) && !isWordChar(text[j + 1])) {
          close = j;
          break;
        }
        j = text.indexOf(ch, j + 1);
      }
      if (close > i + 1) {
        flush();
        out.push(...parseInline(text.slice(i + 1, close), { ...flags, [style]: true }));
        i = close + 1;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

export function parseWhatsAppText(text: string): WaSegment[] {
  const out: WaSegment[] = [];
  // ```mono``` first: its content is never formatted further.
  const parts = text.split(/(```[\s\S]+?```)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith("```") && part.endsWith("```") && part.length > 6) {
      out.push({ text: part.slice(3, -3), mono: true });
    } else {
      out.push(...parseInline(part, {}));
    }
  }
  return out;
}

/** Wrap the selected text in a marker; toggles it off when it is already wrapped. */
export function toggleMarker(value: string, start: number, end: number, marker: string): { value: string; start: number; end: number } {
  const sel = value.slice(start, end);
  const before = value.slice(0, start);
  const after = value.slice(end);
  if (sel.length >= marker.length * 2 && sel.startsWith(marker) && sel.endsWith(marker)) {
    const inner = sel.slice(marker.length, sel.length - marker.length);
    return { value: before + inner + after, start, end: start + inner.length };
  }
  if (before.endsWith(marker) && after.startsWith(marker) && sel.length > 0) {
    return { value: before.slice(0, -marker.length) + sel + after.slice(marker.length), start: start - marker.length, end: end - marker.length };
  }
  const inserted = sel.length ? `${marker}${sel}${marker}` : `${marker}${marker}`;
  const cursor = sel.length ? start + inserted.length : start + marker.length;
  return { value: before + inserted + after, start: sel.length ? start + marker.length : cursor, end: sel.length ? end + marker.length : cursor };
}
