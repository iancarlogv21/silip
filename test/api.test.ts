import { describe, expect, it } from "vitest";
import { GET, OPTIONS } from "../api/preview.js";

const call = (q: string, ip = "203.0.113.9") => GET(new Request(`https://silip.test/api/preview${q}`, { headers: { "x-forwarded-for": ip } }));

describe("GET /api/preview", () => {
  it("asks for a url", async () => {
    const r = await call("");
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe("missing_url");
  });

  it("refuses private addresses with a clear error and open CORS", async () => {
    const r = await call("?url=" + encodeURIComponent("http://169.254.169.254/latest"));
    expect(r.status).toBe(400);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    expect((await r.json()).error.code).toBe("blocked");
  });

  it("rejects bad links", async () => {
    const r = await call("?url=" + encodeURIComponent("ftp://a-site.com"));
    expect((await r.json()).error.code).toBe("invalid_url");
  });

  it("limits each visitor to 60 links a minute", async () => {
    let last: Response | undefined;
    for (let i = 0; i < 61; i++) last = await call("?url=localhost", "198.51.100.77");
    expect(last!.status).toBe(429);
    expect(last!.headers.get("retry-after")).toBeTruthy();
    expect((await call("?url=localhost", "198.51.100.78")).status).toBe(400);
  });

  it("answers preflight requests", () => {
    const r = OPTIONS();
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-methods")).toContain("GET");
  });
});
