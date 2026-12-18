import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";
import { preview, safeFetch, checkUrl, SilipError } from "../src/index.js";

let server: http.Server;
let base = "";
const open = { allowPrivate: true, timeout: 3000 };

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const u = req.url ?? "/";
    if (u === "/page") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(`<html><head><title>Local page</title><meta property="og:image" content="/i.png"></head><body></body></html>`);
    }
    if (u === "/gzip") {
      res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
      return res.end(zlib.gzipSync("<title>Zipped</title>"));
    }
    if (u === "/latin1") {
      res.writeHead(200, { "content-type": "text/html; charset=iso-8859-1" });
      return res.end(Buffer.from("<title>Caf\xe9</title>", "latin1"));
    }
    if (u === "/meta-charset") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(Buffer.concat([Buffer.from('<meta charset="windows-1252"><title>'), Buffer.from([0x93, 0x51, 0x94]), Buffer.from("</title>")]));
    }
    if (u === "/redirect") {
      res.writeHead(301, { location: "/page" });
      return res.end();
    }
    if (u === "/loop") {
      res.writeHead(302, { location: "/loop" });
      return res.end();
    }
    if (u === "/to-meta") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
      return res.end();
    }
    if (u === "/image.png") {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(Buffer.alloc(10));
    }
    if (u === "/doc.pdf") {
      res.writeHead(200, { "content-type": "application/pdf" });
      return res.end(Buffer.alloc(10));
    }
    if (u === "/missing") {
      res.writeHead(404, { "content-type": "text/html" });
      return res.end("nope");
    }
    if (u === "/slow") {
      res.writeHead(200, { "content-type": "text/html" });
      res.write("<title>");
      return;
    }
    if (u === "/huge") {
      res.writeHead(200, { "content-type": "text/html" });
      res.write("<title>Big</title>");
      const chunk = "x".repeat(64 * 1024);
      let n = 0;
      const more = () => {
        while (n++ < 200) if (!res.write(chunk)) return res.once("drain", more);
        res.end();
      };
      return more();
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof SilipError ? e.code : String(e);
  }
};

describe("checkUrl", () => {
  it("adds https when the scheme is missing", () => expect(checkUrl("a-site.com/x").href).toBe("https://a-site.com/x"));
  it("rejects other schemes", () => expect(() => checkUrl("file:///etc/passwd")).toThrow(SilipError));
  it("rejects credentials, odd ports and local names", () => {
    for (const u of ["https://user:pw@a-site.com", "https://a-site.com:8080", "http://localhost", "http://intranet", "http://printer.local"]) {
      expect(() => checkUrl(u), u).toThrow(SilipError);
    }
  });
});

describe("safeFetch", () => {
  it("refuses private addresses by default", async () => {
    expect(await code(safeFetch(`${base}/page`))).toBe("blocked");
    expect(await code(safeFetch("http://169.254.169.254/latest/meta-data/"))).toBe("blocked");
    expect(await code(safeFetch("http://[::1]/"))).toBe("blocked");
    expect(await code(safeFetch("http://2130706433/"))).toBe("blocked");
  });

  it("refuses a redirect into a private address", async () => {
    expect(await code(safeFetch(`${base}/to-meta`, { ...open, allowPrivate: false }))).toBe("blocked");
  });

  it("follows redirects and stops loops", async () => {
    expect((await safeFetch(`${base}/redirect`, open)).url).toBe(`${base}/page`);
    expect(await code(safeFetch(`${base}/loop`, open))).toBe("too_many_redirects");
  });

  it("times out", async () => {
    expect(await code(safeFetch(`${base}/slow`, { ...open, timeout: 300 }))).toBe("timeout");
  });

  it("stops reading big pages", async () => {
    const r = await safeFetch(`${base}/huge`, { ...open, maxBytes: 100_000 });
    expect(r.body.length).toBeLessThan(400_000);
    expect(r.body.toString().startsWith("<title>Big</title>")).toBe(true);
  });
});

describe("preview", () => {
  it("reads a page", async () => {
    const p = await preview(`${base}/page`, open);
    expect(p.title).toBe("Local page");
    expect(p.image?.url).toBe(`${base}/i.png`);
  });

  it("unzips and decodes other charsets", async () => {
    expect((await preview(`${base}/gzip`, open)).title).toBe("Zipped");
    expect((await preview(`${base}/latin1`, open)).title).toBe("Café");
    expect((await preview(`${base}/meta-charset`, open)).title).toBe("“Q”");
  });

  it("describes images and files without downloading them", async () => {
    const img = await preview(`${base}/image.png`, open);
    expect(img.type).toBe("image");
    expect(img.image?.url).toBe(`${base}/image.png`);
    const pdf = await preview(`${base}/doc.pdf`, open);
    expect(pdf.type).toBe("pdf");
    expect(pdf.title).toBe("doc.pdf");
  });

  it("reports error pages", async () => {
    expect(await code(preview(`${base}/missing`, open))).toBe("http_error");
  });
});
