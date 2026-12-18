# silip

[![npm](https://img.shields.io/npm/v/silip-preview)](https://www.npmjs.com/package/silip-preview) [![license](https://img.shields.io/npm/l/silip-preview)](LICENSE) [![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)

**[See it on real links →](https://iancarlogv21.github.io/silip/)**

**Free link previews for your app.** Give it a link and get back its title, description, image, favicon and site name, ready to show as a card in a chat, feed, comment or bookmark list.

### What is a link preview?

When you paste a link in Messenger, Discord or Slack, a small card appears under it with the page's picture, title and summary, so people know what the link is before they open it. Links with a card get opened more and look more trustworthy than bare text.

To show that card, your app needs those details from the linked page. silip fetches the page on your server and hands them back, already cleaned up.

It does what paid link preview services do, on your own server: no API key, no monthly bill and no dependencies. Use it as a Node package (published on npm as `silip-preview`), or deploy it as your own preview API in a few minutes.

```js
import { preview } from "silip-preview";

const card = await preview("github.com");
```

```json
{
  "url": "https://github.com/",
  "title": "GitHub · Change is constant. GitHub keeps you ahead. · GitHub",
  "description": "Join the world's most widely adopted, AI-powered developer platform where millions of developers, businesses, and the largest open source community build software that advances humanity.",
  "siteName": "GitHub",
  "image": { "url": "https://images.ctfassets.net/8aevphvgewt8/76epZKB2wF998m4e4bLLXn/c505f20b00ec70b88b1be5aec42c4be4/OG_image.jpg" },
  "favicon": "https://github.githubassets.com/favicons/favicon.png",
  "type": "object",
  "lang": "en",
  "author": null,
  "publishedAt": null,
  "themeColor": "#1e2327",
  "video": null
}
```

## Where to use it

| Kind of app | What it does there |
| --- | --- |
| Chat and messaging | Shows a card under any link someone sends |
| Social feeds and comments | Turns pasted links into rich posts |
| Bookmark and read-later apps | Saves the title, picture and icon of each link |
| Blogs and docs | Adds link cards to articles without copying details by hand |
| Admin panels and CMSs | Fills in the title and image when an editor pastes a link |
| Newsletters | Builds link previews for each story in an issue |

## Add it to your app

**1. Install it in your project**

```sh
npm install silip-preview
```

**2. Add a small route on your server.** silip has to run on the server, because browsers aren't allowed to read other sites' pages. With Next.js, in `app/api/preview/route.js`:

```js
import { preview } from "silip-preview";

export async function GET(request) {
  const link = new URL(request.url).searchParams.get("url");
  try {
    return Response.json(await preview(link));
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400 });
  }
}
```

With Express:

```js
import express from "express";
import { preview } from "silip-preview";

const app = express();
app.get("/api/preview", async (req, res) => {
  try {
    res.json(await preview(String(req.query.url)));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});
```

**3. Show the card in your app** when someone sends or pastes a link:

```js
const card = await fetch("/api/preview?url=" + encodeURIComponent(link)).then((r) => r.json());

card.title;        // "Philippines - Wikipedia"
card.description;  // "The Philippines, officially the Republic of the Philippines, is..."
card.image?.url;   // the picture for the card
card.favicon;      // the site's small icon
```

That's all: the preview runs on your own server, so there is no key, no quota and no bill. It needs Node 18 or newer, and works with Next.js, Express, Nuxt, SvelteKit, Remix, Hono and any other Node server.

If your backend isn't JavaScript (PHP, Python, Go), deploy your own copy of the preview API below and call it from there.

## Run your own preview API

This repository is also a ready API: `api/preview.ts` is the endpoint and `public/index.html` is a page to try it. Fork it and import it on [Vercel](https://vercel.com/new), or any host that runs Node functions, and you get:

```
GET https://your-app.example/api/preview?url=github.com
```

Then call it from any language:

**JavaScript** (browser, Node, Deno, Bun)

```js
const res = await fetch("https://your-app.example/api/preview?url=" + encodeURIComponent(link));
const card = await res.json();
```

**curl**

```sh
curl "https://your-app.example/api/preview?url=github.com"
```

**Python**

```python
import requests

card = requests.get("https://your-app.example/api/preview", params={"url": link}).json()
```

**PHP**

```php
$card = json_decode(file_get_contents("https://your-app.example/api/preview?url=" . urlencode($link)), true);
```

The endpoint allows calls from any website, caches each answer for a day, and lets each visitor ask for 60 links a minute. Every answer has `x-ratelimit-limit`, `x-ratelimit-remaining` and `x-ratelimit-reset` headers.

### Errors

In Node, `preview()` throws a `SilipError` with a `code` and a plain `message`. The API answers with the same code:

```json
{ "error": { "code": "blocked", "message": "That address is not on the public internet" } }
```

| Code | Status | Meaning |
| --- | --- | --- |
| `missing_url` | 400 | No `?url=` was given |
| `invalid_url` | 400 | Not a valid http or https link |
| `blocked` | 400 | A private or local address |
| `http_error` | 502 | The site answered with an error, such as 404 |
| `unreachable` | 502 | The site could not be reached |
| `too_many_redirects` | 502 | The link redirects more than 5 times |
| `timeout` | 504 | The site took more than 8 seconds |
| `rate_limited` | 429 | Over 60 links in a minute |

## What you get back

Every field is always there. Anything a page doesn't have is `null`.

| Field | What it is |
| --- | --- |
| `url` | The page's real link, after redirects |
| `title` | From `og:title`, then `twitter:title`, `<title>` and JSON-LD |
| `description` | From the share tags or `<meta name="description">`, or the first real paragraph |
| `siteName` | From `og:site_name` or the app name, or else the domain |
| `image` | `{ url, width?, height?, alt? }` from `og:image`, `twitter:image` or JSON-LD |
| `favicon` | The sharpest icon up to 256px, or `/favicon.ico` |
| `type` | `og:type`, or `image`, `video`, `audio`, `pdf` and `file` for links to files |
| `lang` | The page's language, such as `en` or `fil-PH` |
| `author`, `publishedAt` | For articles and posts |
| `themeColor` | The site's brand color |
| `video` | The page's video link, from `og:video` |

## Options

```js
await preview(link, {
  timeout: 8000,       // milliseconds for the whole request
  maxBytes: 1500000,   // stop reading a page after this many bytes
  maxRedirects: 5,
  userAgent: "MyApp/1.0",
});
```

Other exports: `extract(html, url)` reads a page you already have, `checkUrl(link)` checks a link without fetching it, and `isPrivateIp(ip)` tells whether an address is private.

## Safety

A preview service fetches links that strangers send it, so silip refuses to visit anything that isn't on the public internet:

- Only `http` and `https`, on ports 80 and 443, with no usernames or passwords in the link.
- Every address is checked when it is looked up, at every redirect. Local networks, `localhost`, cloud metadata (`169.254.169.254`) and IPv6 private ranges are blocked, including IPv4 addresses written inside IPv6.
- It reads at most 1.5 MB of a page, gives up after 8 seconds, and never downloads images or files it links to.

## Good to know

- Some sites block every automated visitor (Stack Overflow, npm and some shops, for example). Those links return `http_error`.
- silip reads the page's HTML only and does not run its JavaScript, so a site that builds everything in the browser may return little.

## License

MIT
