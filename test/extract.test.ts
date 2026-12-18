import { describe, expect, it } from "vitest";
import { extract, decodeEntities } from "../src/extract.js";

const page = (head: string, html = "") => `<!doctype html><html lang="en"><head>${head}</head><body>${html}</body></html>`;

describe("extract", () => {
  it("reads Open Graph tags", () => {
    const p = extract(
      page(`
      <title>Fallback</title>
      <meta property="og:title" content="Hello &amp; welcome">
      <meta property="og:description" content="A   short
        description">
      <meta property="og:image" content="/img/card.png">
      <meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
      <meta property="og:image:alt" content="A card">
      <meta property="og:site_name" content="Sample Site">
      <meta property="og:type" content="article">
      <meta property="og:locale" content="en_US">`),
      "https://sample-site.com/post/1",
    );
    expect(p.title).toBe("Hello & welcome");
    expect(p.description).toBe("A short description");
    expect(p.image).toEqual({ url: "https://sample-site.com/img/card.png", width: 1200, height: 630, alt: "A card" });
    expect(p.siteName).toBe("Sample Site");
    expect(p.type).toBe("article");
    expect(p.lang).toBe("en-US");
  });

  it("falls back to Twitter tags, then plain tags", () => {
    const p = extract(
      page(`<title> Plain title </title><meta name="twitter:image" content="https://cdn.sample-site.com/x.jpg"><meta name="description" content="Plain description">`),
      "https://www.sample-site.com/",
    );
    expect(p.title).toBe("Plain title");
    expect(p.description).toBe("Plain description");
    expect(p.image?.url).toBe("https://cdn.sample-site.com/x.jpg");
    expect(p.siteName).toBe("sample-site.com");
    expect(p.lang).toBe("en");
  });

  it("handles attribute order, single quotes and no quotes", () => {
    const p = extract(page(`<meta content='Quoted title' property='og:title'><meta content=Bare name=description>`), "https://a-site.com");
    expect(p.title).toBe("Quoted title");
    expect(p.description).toBe("Bare");
  });

  it("picks a good favicon and resolves it against <base>", () => {
    const p = extract(
      page(`<base href="https://static.a-site.com/assets/">
      <link rel="icon" href="favicon-16.png" sizes="16x16">
      <link rel="icon" href="favicon-32.png" sizes="32x32">
      <link rel="apple-touch-icon" href="touch.png">`),
      "https://a-site.com/page",
    );
    expect(p.favicon).toBe("https://static.a-site.com/assets/touch.png");
  });

  it("falls back to /favicon.ico", () => {
    expect(extract(page("<title>x</title>"), "https://a-site.com/deep/page").favicon).toBe("https://a-site.com/favicon.ico");
  });

  it("reads JSON-LD for author, date and image", () => {
    const p = extract(
      page(`<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"NewsArticle","headline":"From LD","author":[{"@type":"Person","name":"Juan Cruz"}],"datePublished":"2026-01-02T03:04:05Z","image":{"url":"https://a-site.com/ld.jpg"}}]}</script>`),
      "https://a-site.com",
    );
    expect(p.title).toBe("From LD");
    expect(p.author).toBe("Juan Cruz");
    expect(p.publishedAt).toBe("2026-01-02T03:04:05Z");
    expect(p.image?.url).toBe("https://a-site.com/ld.jpg");
  });

  it("ignores tags in the body and broken JSON-LD", () => {
    const p = extract(page(`<title>Real</title><script type="application/ld+json">{oops</script>`, `<meta property="og:title" content="Fake">`), "https://a-site.com");
    expect(p.title).toBe("Real");
  });

  it("drops unsafe image links", () => {
    expect(extract(page(`<meta property="og:image" content="javascript:alert(1)">`), "https://a-site.com").image).toBeNull();
    expect(extract(page(`<meta property="og:image" content="data:image/png;base64,AAA">`), "https://a-site.com").image).toBeNull();
  });

  it("keeps theme color only when it is a color", () => {
    expect(extract(page(`<meta name="theme-color" content="#0f172a">`), "https://a-site.com").themeColor).toBe("#0f172a");
    expect(extract(page(`<meta name="theme-color" content="url(x)">`), "https://a-site.com").themeColor).toBeNull();
  });

  it("uses og:url as the page link", () => {
    expect(extract(page(`<meta property="og:url" content="https://a-site.com/real">`), "https://a-site.com/real?utm=x").url).toBe("https://a-site.com/real");
  });

  it("shortens very long text", () => {
    const p = extract(page(`<meta name="description" content="${"word ".repeat(400)}">`), "https://a-site.com");
    expect(p.description!.length).toBeLessThanOrEqual(600);
    expect(p.description!.endsWith("…")).toBe(true);
  });

  it("uses the first real paragraph when there is no description", () => {
    const p = extract(
      page("<title>x</title>", `<p>Short.</p><script>var p = "<p>no</p>"</script><p>The <b data-mw='{"a":"x > y"}'>Philippines</b>,<sup class="reference">[h]</sup> is an archipelagic country in Southeast Asia.[1] It has many islands.</p>`),
      "https://a-site.com",
    );
    expect(p.description).toBe("The Philippines, is an archipelagic country in Southeast Asia. It has many islands.");
  });

  it("returns nulls for an empty page", () => {
    const p = extract("", "https://a-site.com");
    expect(p.title).toBeNull();
    expect(p.description).toBeNull();
    expect(p.image).toBeNull();
    expect(p.siteName).toBe("a-site.com");
  });
});

describe("decodeEntities", () => {
  it("decodes named and numeric entities", () => {
    expect(decodeEntities("Tom &amp; Jerry &#8212; &#x1F600; &rsquo;s &unknown;")).toBe("Tom & Jerry — 😀 ’s &unknown;");
  });
});
