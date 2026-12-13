# AGENTS.md

Guidance for AI coding agents working in this repository.

## What this is

A static, in-browser cryptography lab. It forges an ECDSA signature that verifies against Satoshi
Nakamoto's genesis block key without the private key, explains why that proves nothing, and
demonstrates signature replay (block 170), the SIGHASH_SINGLE bug and the Ed25519 contrast. A
claim checker classifies any pasted key and signature. Vite builds the site to `dist/`; Cloudflare
serves it as static assets, and a small Worker answers `Accept: text/markdown` on the page URL.

## Source of truth

`content/` is the single source for every piece of discoverability text: `site.json` (name, URL,
description, keywords, dates), `faq.json`, `sources.json` and `guide.md`. `seo/plugin.js` turns it
into the page's meta tags, JSON-LD and visible FAQ, and emits the crawler files at build time
(`llms.txt`, `.well-known/llms.txt`, `llms-full.txt`, `index.md`, `robots.txt`, `sitemap.xml`,
`site.webmanifest`, `humans.txt`, the IndexNow key file, `_headers`). Edit `content/`, not the
generated output. The served `llms.txt` comes from this build, not from any file in the repo root.

## Layout

```
src/core.js          all the math: pure functions over @noble/curves and @noble/hashes, no DOM
src/main.js          page controller; reads controls, renders what core returns
src/style.css        design tokens and styles, all prefixed lab-
index.html           markup with %SITE_*% tokens and <!-- @... --> markers the build fills in
content/             site.json, faq.json, sources.json, guide.md
seo/plugin.js        Vite plugin: content/ -> meta, JSON-LD, FAQ and crawler files
src/server.js        MCP server + API definition: tools, resources, prompt over src/core.js
bin/mcp.js           stdio MCP server (npm bin)
worker/index.js      Cloudflare Worker: site (markdown twin for Accept: text/markdown) + API (/mcp, /v1/tools/*, /openapi.json, /api)
scripts/render-images.mjs  renders public/og.png and the app icons
public/              og.png and icons, copied into dist/ as-is
tests/core.test.js            pins every claim the page makes
tests/claim.test.js           pins every checkClaim verdict
tests/api.test.js             REST, MCP over HTTP and stdio, site/API split
tests/discoverability.test.js pins the crawler files, JSON-LD and markdown negotiation
wrangler.toml        Worker name, assets from ./dist, worker runs first for /, /index.html and the API paths; x402 addresses, API_KEYS KV, rate limits, admin token
```

## Commands

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # vitest
npm run build    # static site in dist/
npm run images   # re-render og.png and the icons after changing the look
npm run deploy   # vite build && wrangler deploy (site + API)
npm run mcp      # stdio MCP server
```

Node 20 or newer. `npm run deploy` needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the
environment, or a prior `npx wrangler login`.

## Conventions

- Keep `src/core.js` free of DOM access so the tests can pin it directly.
- `src/main.js` builds the DOM from text nodes only. Do not introduce `innerHTML` for user input or
  computed values.
- Everything on the page runs client-side and nothing the user types leaves the page. Do not add network calls
  or analytics that send input anywhere. The API in `src/server.js` runs the same `src/core.js` server-side;
  it must stay pure computation too (no outbound requests, nothing stored).
- The claim verdict lives in `checkClaim` in `src/core.js`. The page, the API and the MCP server all call it;
  never re-implement a verdict elsewhere.
- The visible FAQ must match the `FAQPage` JSON-LD word for word; a test enforces it, and both come
  from `content/faq.json`.
- The build uses a relative base (`base: './'`) so `dist/` works from any path. Keep asset paths
  relative.
- When a page claim changes, update the matching test in `tests/core.test.js` in the same change.
- After a deploy that changes content, bump `updated` in `content/site.json` and notify IndexNow
  (command in the README).
