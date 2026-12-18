import http from "node:http";
import https from "node:https";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP } from "node:net";
import zlib from "node:zlib";
import { isPrivateIp } from "./ip.js";

export class SilipError extends Error {
  constructor(
    public code:
      | "invalid_url"
      | "blocked"
      | "timeout"
      | "too_many_redirects"
      | "http_error"
      | "not_html"
      | "unreachable",
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "SilipError";
  }
}

export interface FetchOptions {
  timeout?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  /** Only for tests and self-hosting on a private network. */
  allowPrivate?: boolean;
}

export interface Fetched {
  url: string;
  status: number;
  contentType: string;
  body: Buffer;
}

export const DEFAULT_UA =
  "Mozilla/5.0 (compatible; silip/0.1; +https://github.com/iancarlogv21/silip)";

export function checkUrl(input: string, anyPort = false): URL {
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    throw new SilipError("invalid_url", "That is not a valid link");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new SilipError("invalid_url", "Only http and https links work");
  if (u.username || u.password) throw new SilipError("invalid_url", "Links with a username or password are not allowed");
  if (!anyPort && u.port && u.port !== "80" && u.port !== "443") throw new SilipError("blocked", "Only ports 80 and 443 are allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!host.includes(".") && !isIP(host)) throw new SilipError("blocked", "That address is not on the public internet");
  if (/\.(localhost|local|internal|lan|home|corp|intranet)$/i.test(host) || host === "localhost") {
    throw new SilipError("blocked", "That address is not on the public internet");
  }
  u.hash = "";
  return u;
}

function safeLookup(allowPrivate: boolean) {
  return (
    hostname: string,
    options: { all?: boolean } & Record<string, unknown>,
    cb: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
  ) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return cb(err, "", 4);
      const list = addresses as LookupAddress[];
      const bad = !allowPrivate && (list.length === 0 || list.some((a) => isPrivateIp(a.address)));
      if (bad) {
        const e = new Error("blocked") as NodeJS.ErrnoException;
        e.code = "SILIP_BLOCKED";
        return cb(e, "", 4);
      }
      if (options.all) cb(null, list);
      else cb(null, list[0]!.address, list[0]!.family);
    });
  };
}

function decode(res: http.IncomingMessage): NodeJS.ReadableStream {
  const enc = String(res.headers["content-encoding"] || "").toLowerCase();
  if (enc === "gzip" || enc === "x-gzip") return res.pipe(zlib.createGunzip());
  if (enc === "deflate") return res.pipe(zlib.createInflate());
  if (enc === "br") return res.pipe(zlib.createBrotliDecompress());
  return res;
}

function once(url: URL, o: Required<FetchOptions>, accept: string, deadline: number): Promise<{ res: http.IncomingMessage; req: http.ClientRequest }> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && !o.allowPrivate && isPrivateIp(host)) {
      return reject(new SilipError("blocked", "That address is not on the public internet"));
    }
    const mod = url.protocol === "https:" ? https : http;
    const req = mod.request(url, {
      method: "GET",
      headers: {
        "user-agent": o.userAgent,
        accept,
        "accept-language": "en,*;q=0.5",
        "accept-encoding": "gzip, deflate, br",
      },
      lookup: safeLookup(o.allowPrivate) as never,
      timeout: Math.max(1, deadline - Date.now()),
    });
    req.on("response", (res) => resolve({ res, req }));
    req.on("timeout", () => req.destroy(new SilipError("timeout", "The site took too long to answer")));
    req.on("error", (e: NodeJS.ErrnoException) => {
      if (e instanceof SilipError) return reject(e);
      if (e.code === "SILIP_BLOCKED") return reject(new SilipError("blocked", "That address is not on the public internet"));
      reject(new SilipError("unreachable", "Could not reach that site"));
    });
    req.end();
  });
}

/** GET a public page, following redirects, refusing private addresses at every hop. */
export async function safeFetch(input: string | URL, opts: FetchOptions = {}, accept = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5"): Promise<Fetched> {
  const o: Required<FetchOptions> = {
    timeout: opts.timeout ?? 8000,
    maxBytes: opts.maxBytes ?? 1_500_000,
    maxRedirects: opts.maxRedirects ?? 5,
    userAgent: opts.userAgent ?? DEFAULT_UA,
    allowPrivate: opts.allowPrivate ?? false,
  };
  const deadline = Date.now() + o.timeout;
  let url = typeof input === "string" ? checkUrl(input, o.allowPrivate) : input;

  for (let hop = 0; ; hop++) {
    const { res, req } = await once(url, o, accept, deadline);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      if (hop >= o.maxRedirects) throw new SilipError("too_many_redirects", "The link redirects too many times");
      let next: URL;
      try {
        next = new URL(res.headers.location, url);
      } catch {
        throw new SilipError("unreachable", "The site sent a broken redirect");
      }
      url = checkUrl(next.href, o.allowPrivate);
      continue;
    }
    const contentType = String(res.headers["content-type"] || "");
    if (contentType && !/html|xml|^text\//i.test(contentType)) {
      req.destroy();
      return { url: url.href, status, contentType, body: Buffer.alloc(0) };
    }
    const body = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      const stream = decode(res);
      let timedOut = false;
      req.once("timeout", () => (timedOut = true));
      const timer = setTimeout(() => {
        req.destroy();
        reject(new SilipError("timeout", "The site took too long to answer"));
      }, Math.max(1, deadline - Date.now()));
      const done = () => {
        clearTimeout(timer);
        if (timedOut) reject(new SilipError("timeout", "The site took too long to answer"));
        else resolve(Buffer.concat(chunks));
      };
      stream.on("data", (c: Buffer) => {
        chunks.push(c);
        size += c.length;
        if (size >= o.maxBytes) {
          req.destroy();
          done();
        }
      });
      stream.on("end", done);
      stream.on("error", (e) => {
        clearTimeout(timer);
        if (size > 0 || timedOut) done();
        else reject(e instanceof SilipError ? e : new SilipError("unreachable", "Could not read that page"));
      });
    });
    return { url: url.href, status, contentType, body };
  }
}
