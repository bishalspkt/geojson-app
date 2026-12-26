/**
 * Guards for untrusted input (story documents, `?geojson=` data, SDK calls).
 * Anything that reaches an HTML sink or a link target goes through here.
 */

/** The value when it is an absolute http(s) URL, else null. */
export function httpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    return new URL(trimmed).toString();
  } catch {
    return null;
  }
}

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/**
 * Any tag. Quoted values may hold any character, unless a space or digit follows
 * the `<` ("< 5 m"): then it ends at the next `>`, or is text. Time stays
 * proportional to the input however broken it is: an attempt only gets past
 * another `<` inside quotes, and no two attempts can be in the same quote at the
 * same place, so at most three overlap.
 */
const TAG_RE = /<(?:[^<>"'\s\d](?:[^<>"']|"[^"]*"|'[^']*')*|[^<>]*)>/g;
const HREF_RE = /\bhref\s*=\s*(["'])(.*?)\1/i;

/** Undo the few entities attribution strings commonly carry, so re-escaping doesn't double them. */
function decodeBasicEntities(text: string): string {
  return text
    .replace(/&copy;/gi, '©')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&');
}

/**
 * Attribution strings are rendered as HTML by MapLibre's attribution control.
 * Keep only text and `<a href="http(s)://…">` links (opened in a new tab);
 * every other tag or attribute is dropped and all text is escaped.
 */
export function sanitizeAttribution(html: string | undefined | null): string | undefined {
  if (!html) return undefined;
  let out = '';
  let last = 0;
  let link: { href: string | null; label: string } | null = null;
  const addText = (raw: string) => {
    const text = escapeHtml(decodeBasicEntities(raw));
    if (link) link.label += text;
    else out += text;
  };
  for (const m of html.matchAll(TAG_RE)) {
    const tag = m[0];
    addText(html.slice(last, m.index));
    last = m.index + tag.length;
    if (!link) {
      const href = /^<a\b/i.test(tag) && HREF_RE.exec(tag);
      if (href) link = { href: httpUrl(decodeBasicEntities(href[2])), label: '' };
    } else if (/^<\/a\s*>$/i.test(tag)) {
      out += link.href
        ? `<a href="${escapeHtml(link.href)}" target="_blank" rel="noopener noreferrer">${link.label}</a>`
        : link.label;
      link = null;
    }
  }
  addText(html.slice(last));
  if (link) out += link.label; // never closed: keep the text only
  return out.trim() || undefined;
}
