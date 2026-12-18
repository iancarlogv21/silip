import { extract, type Preview } from "./extract.js";
import { safeFetch, checkUrl, SilipError, type FetchOptions } from "./fetch.js";

export { extract, decodeEntities, type Preview, type Image } from "./extract.js";
export { safeFetch, checkUrl, SilipError, type FetchOptions, type Fetched } from "./fetch.js";
export { isPrivateIp } from "./ip.js";

function charsetOf(contentType: string, body: Buffer): string {
  const fromHeader = contentType.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1];
  if (fromHeader) return fromHeader;
  const head = body.subarray(0, 4096).toString("latin1");
  return head.match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)?.[1] ?? "utf-8";
}

// Some Node versions decode windows-1252 as plain latin1, which loses curly quotes and dashes
const CP1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
const LATIN = /^(windows-1252|cp1252|iso-8859-1|latin1|l1|us-ascii|ascii|x-cp1252)$/;

export function decodeBody(contentType: string, body: Buffer): string {
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) return body.subarray(3).toString("utf8");
  const charset = charsetOf(contentType, body).toLowerCase();
  if (LATIN.test(charset)) {
    return body.toString("latin1").replace(/[\x80-\x9f]/g, (c) => CP1252[c.charCodeAt(0) - 0x80]!);
  }
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return body.toString("utf8");
  }
}

function fileName(url: string): string {
  const last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
  return last || new URL(url).hostname;
}

/** Fetch a public link and return what a link card needs. */
export async function preview(url: string, opts: FetchOptions = {}): Promise<Preview> {
  const res = await safeFetch(checkUrl(url, opts.allowPrivate), opts);
  if (res.status >= 400) {
    throw new SilipError("http_error", `The site answered with ${res.status}`, res.status);
  }
  const type = res.contentType.split(";")[0]!.trim().toLowerCase();
  const host = new URL(res.url).hostname.replace(/^www\./, "");
  if (type.startsWith("image/")) {
    return {
      url: res.url,
      title: fileName(res.url),
      description: null,
      siteName: host,
      image: { url: res.url },
      favicon: new URL("/favicon.ico", res.url).href,
      type: "image",
      lang: null,
      author: null,
      publishedAt: null,
      themeColor: null,
      video: null,
    };
  }
  if (type && type !== "text/html" && type !== "application/xhtml+xml" && !type.startsWith("text/")) {
    const kind = type.startsWith("video/") ? "video" : type.startsWith("audio/") ? "audio" : type === "application/pdf" ? "pdf" : "file";
    return {
      url: res.url,
      title: fileName(res.url),
      description: null,
      siteName: host,
      image: null,
      favicon: new URL("/favicon.ico", res.url).href,
      type: kind,
      lang: null,
      author: null,
      publishedAt: null,
      themeColor: null,
      video: kind === "video" ? res.url : null,
    };
  }
  return extract(decodeBody(res.contentType, res.body), res.url);
}
