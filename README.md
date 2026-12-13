# Forge Satoshi Genesis Signature

Live: https://forge-satoshi-genesis-signature.nirholas.workers.dev

Forge an ECDSA signature that verifies against Satoshi Nakamoto's genesis block key in one click, without his private key. Then see exactly why it proves nothing, and how to check a real proof.

Everything runs in your browser. The chain data is embedded and nothing you type leaves the page.

## What it demonstrates

**1. Existential forgery.** ECDSA verification takes a hash `z`, not a message. If a forger may pick `z`, they can make a valid `(r, s, z)` for any public key `P` without its private key. Two constructions are included:

- **Two scalars**, the classic construction: `R = aG + bP`, `r = R.x`, `s = r/b`, `z = ra/b`.
- **One scalar**, after [Adam Gibson's gist](https://gist.github.com/AdamISZ/8dacbbab7525af07c0ca3f12e2262c72): `R = aG + P`, `s = r`, `z = ra`.

Every forgery is checked twice:

- the textbook verification, which shows that the verifier recomputes `u1 = a` and `u2 = b`;
- the unmodified `secp256k1.verify` from `@noble/curves`, the point of [David Burkett's gist](https://gist.github.com/DavidBurkett/48e28469401526c25d715be3e29b6c14).

Output also comes as low-S DER. Pinning `z` to the hash of a real message would need a SHA-256 preimage. That is why the same signature is rejected over any message.

**2. Replay.** The block 170 transaction (`f4184fc5...`, 12 January 2009, 10 BTC to Hal Finney) is embedded raw. The lab takes the signature from its scriptSig and recomputes the legacy sighash. It then verifies the signature against the block 9 key that the transaction spends. The signature is genuine, but it signs that payment and nothing else. The claim checker flags a copied signature in either S form.

**3. The SIGHASH_SINGLE bug.** Bitcoin's original `SignatureHash` returns uint256 ONE (`2^248` read big-endian) when an input has no output at its index. With a throwaway key and synthetic prevouts, the lab shows one signature validating two unrelated transactions. A SIGHASH_ALL signature on the same input does not carry over. Segwit inputs ([BIP143](https://github.com/bitcoin/bips/blob/master/bip-0143.mediawiki)) cannot hit this case.

**4. The Ed25519 contrast.** On Solana the verifier computes `k = SHA-512(R || A || M)` itself, so the forger cannot choose it. The lab runs the forger's move anyway: pick `s` and `k`, then set `R = sB - kA`. noble's verifier rejects the result in strict RFC 8032 mode. Two kinds of address are classified instead of attempted:

- off-curve program-derived addresses, which have no private key;
- small-order points such as the all-zero System Program id, which are not keys at all and which a lenient ZIP-215 verifier would accept about one time in four.

## Claim checker

Paste a public key, a signature and an optional message. Signatures are accepted in three formats:

- `r||s` hex;
- DER hex, with or without a trailing sighash byte;
- Bitcoin Core's 65-byte base64 `signmessage` output.

Each check returns one of five verdicts:

- **Genuine:** verifies over the message, in Bitcoin's signed-message format or over plain SHA-256.
- **Replayed:** the signature is already public on chain.
- **SIGHASH_SINGLE constant:** it verifies over `2^248`.
- **Proves nothing:** it verifies only over a bare hash with no message behind it.
- **Does not verify.**

## Use it from an AI agent

The claim checker and the demos are also an MCP server and a REST API, built on the same `src/core.js` as the page, so an agent gets exactly the verdict a person sees.

| Tool | What it does |
| --- | --- |
| `check_signature_claim` | Judge a key + signature + message (or bare hash): genuine, replayed, SIGHASH_SINGLE constant, proves nothing, or invalid. |
| `forge_hash_only_signature` | Forge `(r, s, z)` against any key (the genesis key by default) and show it signs no message. |
| `list_satoshi_keys` | Satoshi's block 0, 1 and 9 keys with block times, coinbase txids and status. |
| `explain_block170_replay` | Rebuild Satoshi's real block 170 signature from the raw transaction and verify it. |
| `demo_sighash_single_bug` | One signature, two transactions, with throwaway keys. |
| `try_solana_forgery` | Run the forger's move against an Ed25519 (Solana) address and watch it fail. |
| `bitcoin_message_hash` | The digest `signmessage` signs, plus plain SHA-256. |

It also serves the FAQ and Satoshi's keys as resources, and an `assess-satoshi-claim` prompt.

**Hosted** (nothing to install): `https://forge-satoshi-genesis-signature.nirholas.workers.dev/mcp` (MCP over Streamable HTTP)

```sh
claude mcp add --transport http forge-satoshi https://forge-satoshi-genesis-signature.nirholas.workers.dev/mcp
```

**Local** (stdio, Node 20.10+): `npx -y @nirholas/forge-satoshi-genesis-signature`

```json
{ "mcpServers": { "forge-satoshi": { "command": "npx", "args": ["-y", "@nirholas/forge-satoshi-genesis-signature"] } } }
```

**REST**: `POST https://forge-satoshi-genesis-signature.nirholas.workers.dev/v1/tools/<tool>` with JSON arguments (read-only tools also take `GET` with query parameters). [OpenAPI](https://forge-satoshi-genesis-signature.nirholas.workers.dev/openapi.json) · [API page](https://forge-satoshi-genesis-signature.nirholas.workers.dev/api) · [API llms.txt](https://forge-satoshi-genesis-signature.nirholas.workers.dev/api/llms.txt) · [MCP server card](https://forge-satoshi-genesis-signature.nirholas.workers.dev/.well-known/mcp/server-card.json)

```sh
curl -s https://forge-satoshi-genesis-signature.nirholas.workers.dev/v1/tools/check_signature_claim \
  -H 'content-type: application/json' \
  -d '{"satoshiKey":"block9","signature":"<r||s hex, DER or base64>","message":"I am Satoshi Nakamoto"}'
```

Access: free, rate-limited per IP (60 calls a minute), no signup. Past the free tier an agent can keep going by paying $0.01 per call in USDC on Base or Solana via [x402](https://x402.org) (the API answers HTTP 402 with the terms), or use an API key for higher limits. Every tool is pure computation: no network calls, no keys held, nothing stored. The page itself still runs entirely in your browser.

## Layout

- [src/core.js](src/core.js): all the math, as pure functions over `@noble/curves` and `@noble/hashes`, with no DOM.
- [src/main.js](src/main.js): the page controller. It reads the controls and renders what the core returns. It builds the DOM from text nodes only.
- [src/style.css](src/style.css): design tokens and styles, all prefixed `lab-`.
- [index.html](index.html): the markup, with `%SITE_*%` tokens and `<!-- @... -->` markers that the build fills in.
- [content/](content/): the single source for discoverability: [site.json](content/site.json) (name, URL, description, keywords), [faq.json](content/faq.json), [sources.json](content/sources.json) and [guide.md](content/guide.md).
- [seo/plugin.js](seo/plugin.js): the Vite plugin that turns `content/` into the page's meta tags, JSON-LD and FAQ, and into every crawler file listed below.
- [src/server.js](src/server.js): the MCP server and API definition: seven tools, two resources and a prompt, each a thin wrapper over `src/core.js`.
- [bin/mcp.js](bin/mcp.js): the stdio MCP server published to npm.
- [worker/index.js](worker/index.js): the Cloudflare Worker. It serves the site (answering `Accept: text/markdown` with the markdown twin of the page) and the API: `/mcp`, `/v1/tools/*`, `/openapi.json` and `/api`, via [@nirholas/agent-api-kit](https://github.com/nirholas/agent-api-kit).
- [scripts/render-images.mjs](scripts/render-images.mjs): renders `public/og.png` (with a real forgery against the genesis key) and the app icons.
- [tests/](tests/): 33 tests in [core.test.js](tests/core.test.js) pin every claim the page makes (the block 170 transaction is re-serialized byte for byte and its txid checked); [claim.test.js](tests/claim.test.js) pins every claim-checker verdict; [api.test.js](tests/api.test.js) covers the REST API, MCP over HTTP and stdio, and the site/API split; [discoverability.test.js](tests/discoverability.test.js) pins the crawler files, the JSON-LD and the markdown negotiation.

## Run it

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # vitest
npm run build    # static site in dist/, served from any path
npm run images   # re-render og.png and the icons after changing the look
npm run deploy   # build and publish to Cloudflare (site + API)
npm run mcp      # the MCP server over stdio
```

The build is a static folder with relative asset paths. It works on Cloudflare, GitHub Pages, any CDN, or from a subfolder.

`npm run deploy` reads the Worker name and asset folder from [wrangler.toml](wrangler.toml). Cloudflare serves `dist/` as static assets; the Worker script runs only for the page URL and the API paths. The x402 receiving addresses, the API-key store, the rate limits and the admin token are configured there too. It needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment, or a prior `npx wrangler login`.

## Discoverability (SEO and AI answer engines)

Edit [content/](content/), not the generated files. `npm run build` produces:

| File | For |
| --- | --- |
| `index.html` meta, canonical, Open Graph, Twitter card | search results and link previews |
| JSON-LD: `WebSite`, `WebApplication`, `SoftwareSourceCode`, `FAQPage`, `HowTo` | rich results and answer engines |
| Visible FAQ section | the same answers as the `FAQPage` data, word for word (a test enforces it) |
| `/llms.txt`, `/.well-known/llms.txt` | the [llms.txt](https://llmstxt.org) index for AI assistants |
| `/llms-full.txt` | the whole guide, FAQ and embedded chain data in one file |
| `/index.md`, or `/` with `Accept: text/markdown` | the page as markdown |
| `/robots.txt` | all crawlers allowed, AI crawlers named, [content signals](https://contentsignals.org) set |
| `/sitemap.xml`, `/site.webmanifest`, `/humans.txt` | indexing, install metadata, authorship |
| `/<key>.txt` | [IndexNow](https://www.indexnow.org) ownership, so changes can be pushed to Bing and others |
| `/_headers` | content types, canonical `Link` headers on the text twins, asset caching |

After a deploy that changes content, bump `updated` in [content/site.json](content/site.json) and notify IndexNow:

```sh
curl "https://api.indexnow.org/indexnow?url=https://forge-satoshi-genesis-signature.nirholas.workers.dev/&key=$(node -p "require('./content/site.json').indexNowKey")"
```

## Credits

- [David Burkett](https://gist.github.com/DavidBurkett/48e28469401526c25d715be3e29b6c14): the same forgery verified with an unmodified library verifier.
- [Adam Gibson](https://gist.github.com/AdamISZ/8dacbbab7525af07c0ca3f12e2262c72): the one-scalar construction and DER output.
- [WIZSEC](https://blog.wizsec.jp/2023/07/ppap2.html): how fake signature proofs have been presented in practice.
- [@noble/curves](https://github.com/paulmillr/noble-curves): the elliptic-curve implementation behind every verdict.

Licensed under Apache 2.0.
