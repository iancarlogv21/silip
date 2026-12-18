import { preview, SilipError } from "../src/index.js";

const WINDOW = 60_000;
const LIMIT = 60;
const hits = new Map<string, { n: number; reset: number }>();

function limited(ip: string): { ok: boolean; left: number; reset: number } {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  let h = hits.get(ip);
  if (!h || h.reset < now) hits.set(ip, (h = { n: 0, reset: now + WINDOW }));
  h.n++;
  return { ok: h.n <= LIMIT, left: Math.max(0, LIMIT - h.n), reset: Math.ceil((h.reset - now) / 1000) };
}

const STATUS: Record<SilipError["code"], number> = {
  invalid_url: 400,
  blocked: 400,
  timeout: 504,
  too_many_redirects: 502,
  http_error: 502,
  not_html: 422,
  unreachable: 502,
};

function json(body: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff",
      ...extra,
    },
  });
}

export function OPTIONS(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-max-age": "86400",
    },
  });
}

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const url = params.get("url")?.trim();
  if (!url) return json({ error: { code: "missing_url", message: "Add ?url= with the link to preview" } }, 400);

  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || request.headers.get("x-real-ip") || "?";
  const rate = limited(ip);
  const rateHeaders = { "x-ratelimit-limit": String(LIMIT), "x-ratelimit-remaining": String(rate.left), "x-ratelimit-reset": String(rate.reset) };
  if (!rate.ok) {
    return json({ error: { code: "rate_limited", message: `Up to ${LIMIT} links a minute. Try again in ${rate.reset}s` } }, 429, { ...rateHeaders, "retry-after": String(rate.reset) });
  }

  try {
    const data = await preview(url);
    return json(data, 200, { ...rateHeaders, "cache-control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800" });
  } catch (e) {
    if (e instanceof SilipError) {
      return json({ error: { code: e.code, message: e.message, ...(e.status ? { status: e.status } : {}) } }, STATUS[e.code], {
        ...rateHeaders,
        "cache-control": e.code === "invalid_url" || e.code === "blocked" ? "public, s-maxage=86400" : "public, s-maxage=300",
      });
    }
    return json({ error: { code: "internal", message: "Something went wrong" } }, 500, rateHeaders);
  }
}
