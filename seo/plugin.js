// Discoverability layer for search engines and AI answer engines.
//
// One set of sources (content/site.json, faq.json, sources.json, guide.md)
// produces everything a crawler or an LLM looks for, so the page, its JSON-LD,
// its markdown twin and llms.txt can never disagree:
//
//   index.html            meta tags, canonical, Open Graph, JSON-LD, visible FAQ
//   /index.md             the page as markdown (also served for Accept: text/markdown)
//   /llms.txt             llmstxt.org index, plus a copy at /.well-known/llms.txt
//   /llms-full.txt        the whole guide, FAQ and embedded chain data in one file
//   /robots.txt           every crawler allowed, AI crawlers named, content signals
//   /sitemap.xml          the canonical URL
//   /site.webmanifest     installable app metadata
//   /humans.txt           authorship
//   /<key>.txt            IndexNow ownership key
//   /_headers             Cloudflare headers: content types, canonical links, caching
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SATOSHI_KEYS, replayExample, toHex32 } from '../src/core.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const readJson = (p) => JSON.parse(readFileSync(root + p, 'utf8'));

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function load() {
	const site = readJson('content/site.json');
	const faq = readJson('content/faq.json');
	const sources = readJson('content/sources.json');
	const guide = readFileSync(root + 'content/guide.md', 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => site[k] ?? '');
	return { site, faq, sources, guide };
}

// ── Markdown outputs ─────────────────────────────────────────────────────────

const faqMarkdown = (faq) => ['## Frequently asked questions', '', ...faq.flatMap(({ q, a }) => [`### ${q}`, '', a, ''])].join('\n');

const sourcesMarkdown = (site, sources) =>
	['## Sources', '', ...sources.map((s) => `- [${s.name}](${s.url}): ${s.note}`), '', `Source code: ${site.repo} (Apache 2.0).`, ''].join('\n');

function pageMarkdown({ site, faq, sources, guide }) {
	return [guide.trimEnd(), '', faqMarkdown(faq), sourcesMarkdown(site, sources)].join('\n');
}

function chainDataMarkdown() {
	const replay = replayExample();
	return [
		'## Embedded chain data',
		'',
		'The values the page works from, generated from its own source code.',
		'',
		...SATOSHI_KEYS.flatMap((k) => [
			`### ${k.label} (height ${k.height}, ${k.time})`,
			'',
			`- Coinbase txid: \`${k.coinbaseTxid}\``,
			`- Public key: \`${k.pubkey}\``,
			`- Status: ${k.status}`,
			'',
		]),
		`### Block 170 replay`,
		'',
		`- Transaction: \`${replay.txid}\` (height ${replay.height}, ${replay.time})`,
		`- Spends: the ${replay.spends.label} coinbase`,
		`- Signature r: \`${toHex32(replay.r)}\``,
		`- Signature s: \`${toHex32(replay.s)}\``,
		`- Legacy sighash z (SIGHASH_ALL): \`${toHex32(replay.z)}\``,
		`- Verifies against the block 9 key: ${replay.valid && replay.nobleValid ? 'yes' : 'no'}`,
		'',
	].join('\n');
}

function llmsTxt({ site, faq }) {
	return [
		`# ${site.name}`,
		'',
		`> ${site.summary}`,
		'',
		'Key facts:',
		'',
		"- ECDSA verification takes a hash, not a message, so anyone who may choose the hash can forge a valid signature for any public key, including Satoshi Nakamoto's genesis block key.",
		'- Such a signature proves nothing. Real proof is a signature over a full message chosen by someone else, verified with standard tooling, or coins moving on chain.',
		'- The page runs client-side in the browser; nothing typed is sent anywhere. The same checks are available to agents as an MCP server and REST API.',
		'',
		'## Docs',
		'',
		`- [Full guide](${site.url}/llms-full.txt): the forgery, replay, SIGHASH_SINGLE, Ed25519 contrast, claim checker, FAQ and embedded chain data in one file`,
		`- [Page as markdown](${site.url}/index.md): the interactive page's content`,
		`- [Interactive lab](${site.url}/): forge a signature, check a claim`,
		'',
		'## API and MCP server',
		'',
		`- [MCP endpoint](${site.url}/mcp): Streamable HTTP; tools check_signature_claim, forge_hash_only_signature, list_satoshi_keys, explain_block170_replay, demo_sighash_single_bug, try_solana_forgery, bitcoin_message_hash`,
		`- [API llms.txt](${site.url}/api/llms.txt): endpoints, access (free tier, API keys, x402) and every tool`,
		`- [OpenAPI](${site.url}/openapi.json): REST, POST /v1/tools/<tool>`,
		'- Local MCP server: `npx -y @nirholas/forge-satoshi-genesis-signature`',
		'',
		'## FAQ',
		'',
		...faq.map(({ q }) => `- [${q}](${site.url}/#faq)`),
		'',
		'## Optional',
		'',
		`- [Source code](${site.repo}): Apache 2.0, vanilla JS, @noble/curves`,
		'',
	].join('\n');
}

// ── Crawler files ────────────────────────────────────────────────────────────

// Named so a site owner reading robots.txt can see AI crawlers are invited, not
// merely tolerated by the wildcard.
const AI_CRAWLERS = [
	'GPTBot',
	'OAI-SearchBot',
	'ChatGPT-User',
	'ClaudeBot',
	'Claude-SearchBot',
	'Claude-User',
	'anthropic-ai',
	'PerplexityBot',
	'Perplexity-User',
	'Google-Extended',
	'Googlebot',
	'Bingbot',
	'Applebot',
	'Applebot-Extended',
	'DuckAssistBot',
	'Amazonbot',
	'Meta-ExternalAgent',
	'MistralAI-User',
	'cohere-ai',
	'YouBot',
	'CCBot',
];

const robotsTxt = ({ site }) =>
	[
		'# Everyone is welcome: search engines, AI search and AI assistants.',
		'# Content signals (https://contentsignals.org): search, AI answers and AI training all allowed.',
		'',
		'User-agent: *',
		'Content-Signal: search=yes, ai-input=yes, ai-train=yes',
		'Allow: /',
		'',
		...AI_CRAWLERS.flatMap((ua) => [`User-agent: ${ua}`, 'Allow: /', '']),
		`Sitemap: ${site.url}/sitemap.xml`,
		'',
		`# LLM-readable summary: ${site.url}/llms.txt`,
		'',
	].join('\n');

const sitemapXml = ({ site }) =>
	[
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		'\t<url>',
		`\t\t<loc>${site.url}/</loc>`,
		`\t\t<lastmod>${site.updated}</lastmod>`,
		'\t\t<changefreq>monthly</changefreq>',
		'\t\t<priority>1.0</priority>',
		'\t</url>',
		'</urlset>',
		'',
	].join('\n');

const webManifest = ({ site }) =>
	JSON.stringify(
		{
			name: site.name,
			short_name: site.shortName,
			description: site.description,
			start_url: './',
			scope: './',
			display: 'standalone',
			background_color: '#0a0a0a',
			theme_color: '#0a0a0a',
			categories: ['education', 'utilities'],
			icons: [
				{ src: './favicon.svg', sizes: 'any', type: 'image/svg+xml' },
				{ src: './icon-192.png', sizes: '192x192', type: 'image/png' },
				{ src: './icon-512.png', sizes: '512x512', type: 'image/png' },
				{ src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
			],
		},
		null,
		'\t',
	) + '\n';

const humansTxt = ({ site }) =>
	['/* TEAM */', `Author: ${site.author}`, `Site: ${site.authorUrl}`, '', '/* SITE */', `Last update: ${site.updated}`, 'Standards: HTML5, CSS3, ES2022', 'Components: Vite, @noble/curves, @noble/hashes', `Source: ${site.repo}`, ''].join('\n');

// Cloudflare static-asset headers. The markdown and text twins point search
// engines at the HTML page as canonical so they are not ranked as duplicates.
const headersFile = ({ site }) =>
	[
		'/*',
		'  X-Content-Type-Options: nosniff',
		'  Referrer-Policy: strict-origin-when-cross-origin',
		'',
		'/assets/*',
		'  Cache-Control: public, max-age=31536000, immutable',
		'',
		'/index.md',
		'  Content-Type: text/markdown; charset=utf-8',
		`  Link: <${site.url}/>; rel="canonical"`,
		'',
		'/llms.txt',
		'  Content-Type: text/plain; charset=utf-8',
		`  Link: <${site.url}/>; rel="canonical"`,
		'',
		'/llms-full.txt',
		'  Content-Type: text/plain; charset=utf-8',
		`  Link: <${site.url}/>; rel="canonical"`,
		'',
		'/.well-known/llms.txt',
		'  Content-Type: text/plain; charset=utf-8',
		`  Link: <${site.url}/>; rel="canonical"`,
		'',
		'/site.webmanifest',
		'  Content-Type: application/manifest+json',
		'',
	].join('\n');

export function generatedFiles() {
	const c = load();
	const markdown = pageMarkdown(c);
	const llms = llmsTxt(c);
	return {
		'index.md': markdown,
		'llms.txt': llms,
		'.well-known/llms.txt': llms,
		'llms-full.txt': `${markdown}\n${chainDataMarkdown()}`,
		'robots.txt': robotsTxt(c),
		'sitemap.xml': sitemapXml(c),
		'site.webmanifest': webManifest(c),
		'humans.txt': humansTxt(c),
		[`${c.site.indexNowKey}.txt`]: c.site.indexNowKey,
		_headers: headersFile(c),
	};
}

// ── index.html ───────────────────────────────────────────────────────────────

function jsonLd({ site, faq }) {
	const id = (frag) => `${site.url}/#${frag}`;
	const graph = [
		{
			'@type': 'WebSite',
			'@id': id('website'),
			url: `${site.url}/`,
			name: site.name,
			description: site.description,
			inLanguage: 'en',
		},
		{
			'@type': 'WebApplication',
			'@id': id('app'),
			name: site.name,
			url: `${site.url}/`,
			description: site.summary,
			applicationCategory: 'EducationalApplication',
			applicationSubCategory: 'Cryptography',
			operatingSystem: 'Any (runs in a web browser)',
			browserRequirements: 'Requires JavaScript (ES2022).',
			isAccessibleForFree: true,
			offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
			image: `${site.url}/og.png`,
			screenshot: `${site.url}/og.png`,
			keywords: site.keywords.join(', '),
			license: 'https://www.apache.org/licenses/LICENSE-2.0',
			author: { '@type': 'Person', name: site.author, url: site.authorUrl },
			datePublished: site.published,
			dateModified: site.updated,
			isPartOf: { '@id': id('website') },
			about: [
				{ '@type': 'Thing', name: 'Elliptic Curve Digital Signature Algorithm', sameAs: 'https://en.wikipedia.org/wiki/Elliptic_Curve_Digital_Signature_Algorithm' },
				{ '@type': 'Thing', name: 'Genesis block', sameAs: 'https://en.bitcoin.it/wiki/Genesis_block' },
				{ '@type': 'Person', name: 'Satoshi Nakamoto', sameAs: 'https://en.wikipedia.org/wiki/Satoshi_Nakamoto' },
				{ '@type': 'Thing', name: 'Digital signature forgery', sameAs: 'https://en.wikipedia.org/wiki/Digital_signature_forgery' },
			],
			featureList: [
				"Forge an ECDSA signature that verifies against Satoshi's genesis block public key",
				'Step-by-step verification math for every forgery',
				'Replay of the genuine block 170 signature from the raw transaction',
				'SIGHASH_SINGLE constant-digest bug demonstration',
				'Ed25519 (Solana) forgery attempt and address classification',
				'Claim checker for r||s, DER and Bitcoin Core signmessage signatures',
			],
		},
		{
			'@type': 'SoftwareSourceCode',
			'@id': id('code'),
			name: site.name,
			codeRepository: site.repo,
			programmingLanguage: 'JavaScript',
			license: 'https://www.apache.org/licenses/LICENSE-2.0',
			author: { '@type': 'Person', name: site.author, url: site.authorUrl },
			targetProduct: { '@id': id('app') },
		},
		{
			'@type': 'FAQPage',
			'@id': id('faq'),
			mainEntity: faq.map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
		},
		{
			'@type': 'HowTo',
			'@id': id('howto'),
			name: 'How to check a claimed Satoshi Nakamoto signature',
			description: 'Decide whether a signature presented as proof of being Satoshi proves anything.',
			tool: [{ '@type': 'HowToTool', name: 'Bitcoin Core verifymessage, or the claim checker on this page' }],
			step: [
				{ '@type': 'HowToStep', name: 'Get the full message', text: 'Ask for the public key or address, the signature, and the full message exactly as signed. A hash alone is not enough.', url: `${site.url}/#inspector` },
				{ '@type': 'HowToStep', name: 'Verify it with standard tooling', text: "Check the signature over the message with Bitcoin Core's verifymessage or the claim checker on this page.", url: `${site.url}/#inspector` },
				{ '@type': 'HowToStep', name: 'Rule out replay and SIGHASH_SINGLE', text: 'Reject a signature that already appears on chain, such as the block 170 signature, or one that verifies only over the SIGHASH_SINGLE constant 1.', url: `${site.url}/#inspector` },
				{ '@type': 'HowToStep', name: 'Insist on a message someone else chose', text: "The message must be chosen by the challenger and unpredictable to the signer, for example today's date and a news headline.", url: `${site.url}/#faq` },
			],
		},
	];
	// Escape "<" so no string in the data can close the script element.
	return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, '\t').replace(/</g, '\\u003c');
}

const faqHtml = (faq) =>
	faq.map(({ q, a }) => `<div class="lab-faq-item">\n\t<h3>${esc(q)}</h3>\n\t<p>${esc(a)}</p>\n</div>`).join('\n');

const sourcesHtml = (sources) => sources.map((s) => `<li><a href="${esc(s.url)}" rel="noopener">${esc(s.name)}</a>: ${esc(s.note)}</li>`).join('\n');

export function renderIndexHtml(html) {
	const c = load();
	const { site } = c;
	const tokens = {
		NAME: site.name,
		TITLE: site.title,
		DESCRIPTION: site.description,
		URL: site.url,
		REPO: site.repo,
		REPO_LABEL: site.repo.replace(/^https:\/\//, ''),
		AUTHOR: site.author,
		KEYWORDS: site.keywords.join(', '),
		PUBLISHED: site.published,
		UPDATED: site.updated,
	};
	let out = html.replace(/%SITE_(\w+)%/g, (m, k) => {
		if (!(k in tokens)) throw new Error(`index.html uses unknown token ${m}`);
		return esc(tokens[k]);
	});
	const blocks = {
		'<!-- @jsonld -->': `<script type="application/ld+json">\n${jsonLd(c)}\n</script>`,
		'<!-- @faq -->': faqHtml(c.faq),
		'<!-- @sources -->': sourcesHtml(c.sources),
	};
	for (const [marker, value] of Object.entries(blocks)) {
		if (!out.includes(marker)) throw new Error(`index.html is missing the ${marker} marker`);
		out = out.replace(marker, value);
	}
	return out;
}

const CONTENT_TYPES = { md: 'text/markdown; charset=utf-8', txt: 'text/plain; charset=utf-8', xml: 'application/xml; charset=utf-8', webmanifest: 'application/manifest+json' };

export default function seo() {
	return {
		name: 'seo-and-ai-discoverability',
		transformIndexHtml: { order: 'pre', handler: renderIndexHtml },
		generateBundle() {
			for (const [fileName, source] of Object.entries(generatedFiles())) this.emitFile({ type: 'asset', fileName, source });
		},
		// The same files in dev, regenerated on every request so edits show at once.
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const path = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\//, '');
				const files = generatedFiles();
				if (!path || path === '_headers' || !(path in files)) return next();
				res.setHeader('Content-Type', CONTENT_TYPES[path.split('.').pop()] ?? 'text/plain; charset=utf-8');
				res.end(files[path]);
			});
		},
	};
}
