export interface Image {
  url: string;
  width?: number;
  height?: number;
  alt?: string;
}

export interface Preview {
  url: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  image: Image | null;
  favicon: string | null;
  type: string | null;
  lang: string | null;
  author: string | null;
  publishedAt: string | null;
  themeColor: string | null;
  video: string | null;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  middot: "·",
  bull: "•",
  copy: "©",
  reg: "®",
  trade: "™",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function clean(s: string | undefined | null, max = 500): string | null {
  if (!s) return null;
  let t = decodeEntities(s).replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (t.length > max) t = t.slice(0, max - 1).trimEnd() + "…";
  return t;
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const body = tag.replace(/^<\s*[a-z0-9]+/i, "").replace(/\/?>$/, "");
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const k = m[1]!.toLowerCase();
    if (!(k in out)) out[k] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

function abs(href: string | undefined | null, base: string): string | null {
  if (!href) return null;
  const h = decodeEntities(href.trim());
  if (!h || h.startsWith("data:") || h.startsWith("javascript:")) return null;
  try {
    const u = new URL(h, base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function num(s: string | undefined): number | undefined {
  const n = s ? parseInt(s, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Only the part of the page that holds the tags we read. */
export function headOf(html: string): string {
  const end = html.search(/<\/head\s*>|<body[\s>]/i);
  return end > 0 ? html.slice(0, end) : html.slice(0, 300_000);
}

function jsonLd(head: string, html: string) {
  const found: { author?: string; publishedAt?: string; image?: string; title?: string; description?: string } = {};
  const src = head.length < html.length ? html.slice(0, 600_000) : head;
  const re = /<script[^>]+type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]!.trim());
    } catch {
      continue;
    }
    const items: unknown[] = [];
    const walk = (d: unknown) => {
      if (Array.isArray(d)) d.forEach(walk);
      else if (d && typeof d === "object") {
        items.push(d);
        const g = (d as Record<string, unknown>)["@graph"];
        if (g) walk(g);
      }
    };
    walk(data);
    for (const it of items as Record<string, unknown>[]) {
      const name = (v: unknown): string | undefined =>
        typeof v === "string" ? v : Array.isArray(v) ? name(v[0]) : v && typeof v === "object" ? name((v as Record<string, unknown>).name) : undefined;
      const url = (v: unknown): string | undefined =>
        typeof v === "string" ? v : Array.isArray(v) ? url(v[0]) : v && typeof v === "object" ? url((v as Record<string, unknown>).url) : undefined;
      found.author ??= name(it.author);
      found.publishedAt ??= typeof it.datePublished === "string" ? it.datePublished : undefined;
      found.image ??= url(it.image) ?? url(it.thumbnailUrl);
      found.title ??= typeof it.headline === "string" ? it.headline : undefined;
      found.description ??= typeof it.description === "string" ? it.description : undefined;
    }
  }
  return found;
}

/** The first real paragraph, for pages with no description of their own. */
function firstParagraph(html: string): string | null {
  const body = html.slice(0, 400_000).replace(/<(script|style|noscript|template|svg)[^>]*>[\s\S]*?<\/\1>/gi, "");
  for (const m of body.matchAll(/<p[\s>][\s\S]*?<\/p>/gi)) {
    const plain = m[0]
      .replace(/<sup[\s>][\s\S]*?<\/sup>/gi, "")
      .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, "")
      .replace(/\[\s*[\w\d]{1,4}\s*\]/g, "");
    const text = clean(plain, 300)?.replace(/\s+([,.;:!?)])/g, "$1").replace(/\(\s+/g, "(") ?? null;
    if (text && text.length >= 60) return text;
  }
  return null;
}

function siteFromHost(url: string): string {
  const host = new URL(url).hostname.replace(/^www\./, "");
  return host;
}

/** Read a page's title, description, image and the rest from its HTML. */
export function extract(html: string, pageUrl: string): Preview {
  const head = headOf(html);
  const meta: Record<string, string> = {};
  const icons: { href: string; rel: string; size: number }[] = [];
  let canonical: string | null = null;
  let base = pageUrl;

  const baseTag = head.match(/<base\s[^>]*>/i);
  if (baseTag) base = abs(attrs(baseTag[0]).href, pageUrl) ?? pageUrl;

  for (const m of head.matchAll(/<meta\s[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property || a.name || a.itemprop || "").toLowerCase().trim();
    const val = a.content ?? a.value;
    if (key && val !== undefined && !(key in meta)) meta[key] = val;
    if (a["http-equiv"]?.toLowerCase() === "content-language" && a.content && !meta["content-language"]) meta["content-language"] = a.content;
  }
  for (const m of head.matchAll(/<link\s[^>]*>/gi)) {
    const a = attrs(m[0]);
    const rel = (a.rel || "").toLowerCase().split(/\s+/);
    if (rel.includes("canonical") && !canonical) canonical = abs(a.href, base);
    if (rel.includes("icon") || rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed")) {
      const href = abs(a.href, base);
      if (!href) continue;
      const size = Math.max(0, ...(a.sizes || "").split(/\s+/).map((s) => parseInt(s, 10) || 0));
      icons.push({ href, rel: rel.join(" "), size: size || (rel.includes("apple-touch-icon") ? 180 : a.type?.includes("svg") || href.endsWith(".svg") ? 512 : 16) });
    }
  }

  const titleTag = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const ld = jsonLd(head, html);
  const htmlLang = html.slice(0, 3000).match(/<html\s[^>]*\blang\s*=\s*["']?([a-z]{2,3}(?:[-_][a-z0-9]{2,8})*)/i)?.[1];

  const finalUrl = abs(meta["og:url"], base) ?? canonical ?? pageUrl;
  const imgUrl =
    abs(meta["og:image:secure_url"], base) ??
    abs(meta["og:image"], base) ??
    abs(meta["og:image:url"], base) ??
    abs(meta["twitter:image"], base) ??
    abs(meta["twitter:image:src"], base) ??
    abs(ld.image, base) ??
    abs(head.match(/<link\s[^>]*rel\s*=\s*["']?image_src[^>]*>/i) ? attrs(head.match(/<link\s[^>]*rel\s*=\s*["']?image_src[^>]*>/i)![0]).href : null, base);

  const image: Image | null = imgUrl
    ? {
        url: imgUrl,
        ...(num(meta["og:image:width"]) ? { width: num(meta["og:image:width"]) } : {}),
        ...(num(meta["og:image:height"]) ? { height: num(meta["og:image:height"]) } : {}),
        ...(clean(meta["og:image:alt"] ?? meta["twitter:image:alt"], 300) ? { alt: clean(meta["og:image:alt"] ?? meta["twitter:image:alt"], 300)! } : {}),
      }
    : null;

  // The biggest square-ish icon reads best in a card
  icons.sort((a, b) => b.size - a.size);
  const favicon = icons.find((i) => i.size <= 256)?.href ?? icons[0]?.href ?? abs("/favicon.ico", pageUrl);

  const theme = meta["theme-color"] ?? meta["msapplication-tilecolor"];
  const author = clean(meta["author"] ?? meta["article:author"] ?? meta["twitter:creator"] ?? ld.author, 120);

  return {
    url: finalUrl,
    title: clean(meta["og:title"] ?? meta["twitter:title"] ?? titleTag ?? ld.title ?? meta["title"], 300),
    description: clean(meta["og:description"] ?? meta["twitter:description"] ?? meta["description"] ?? ld.description, 600) ?? firstParagraph(html),
    siteName: clean(meta["og:site_name"] ?? meta["application-name"] ?? meta["apple-mobile-web-app-title"], 120) ?? siteFromHost(finalUrl),
    image,
    favicon,
    type: clean(meta["og:type"], 60),
    lang: clean((meta["og:locale"] ?? htmlLang ?? meta["content-language"])?.replace("_", "-"), 20),
    author: author && /^https?:\/\//.test(author) ? null : author,
    publishedAt: clean(meta["article:published_time"] ?? meta["og:published_time"] ?? meta["date"] ?? ld.publishedAt, 40),
    themeColor: theme && /^#[0-9a-f]{3,8}$|^(rgb|hsl)a?\(/i.test(theme.trim()) ? theme.trim() : null,
    video: abs(meta["og:video:secure_url"] ?? meta["og:video:url"] ?? meta["og:video"], base),
  };
}
