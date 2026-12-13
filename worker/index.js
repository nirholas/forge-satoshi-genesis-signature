// One Worker serves the static site and the agent API.
//
// The site is static assets. The Worker runs first only for the page itself and
// the API paths (run_worker_first in wrangler.toml): agents that ask the page
// for markdown get /index.md from the same URL, browsers get the HTML page, and
// /mcp, /v1/tools/*, /openapi.json and /api are the MCP server and REST API
// defined in src/server.js (via @nirholas/agent-api-kit).

import { createWorker } from '@nirholas/agent-api-kit';
import server from '../src/server.js';

/**
 * The q-value an Accept header gives a media type, taken from the most specific
 * matching range, as RFC 9110 says: an exact type beats a subtype wildcard,
 * which beats the full wildcard. 0 when nothing matches.
 */
export function acceptQuality(accept, type) {
	const [tMain, tSub] = type.split('/');
	let best = { specificity: -1, q: 0 };
	for (const part of String(accept || '').toLowerCase().split(',')) {
		const [range, ...params] = part.split(';').map((s) => s.trim());
		const [main, sub] = range.split('/');
		if (!((main === tMain || main === '*') && (sub === tSub || sub === '*'))) continue;
		const specificity = (main === '*' ? 0 : 1) + (sub === '*' ? 0 : 1);
		if (specificity <= best.specificity) continue;
		const qParam = params.find((p) => p.startsWith('q='));
		const q = qParam ? Number.parseFloat(qParam.slice(2)) : 1;
		best = { specificity, q: Number.isFinite(q) ? q : 0 };
	}
	return best.q;
}

/** True when the client names text/markdown and prefers it at least as much as HTML. */
export function wantsMarkdown(accept) {
	// Browsers send wildcards and never name markdown, so they always get HTML.
	if (!/\btext\/markdown\b/i.test(String(accept || ''))) return false;
	const md = acceptQuality(accept, 'text/markdown');
	return md > 0 && md >= acceptQuality(accept, 'text/html');
}

const ALTERNATES = '</index.md>; rel="alternate"; type="text/markdown", </llms.txt>; rel="alternate"; type="text/plain"';

function withHeaders(response, headers) {
	const out = new Response(response.body, response);
	for (const [k, v] of Object.entries(headers)) out.headers.set(k, v);
	return out;
}

/** The site: markdown twin for agents that ask for it, otherwise the asset as-is. */
export async function serveSite(request, env) {
	if (wantsMarkdown(request.headers.get('Accept'))) {
		const md = await env.ASSETS.fetch(new Request(new URL('/index.md', request.url), { headers: request.headers }));
		return withHeaders(md, { 'Content-Type': 'text/markdown; charset=utf-8', Vary: 'Accept' });
	}
	const page = await env.ASSETS.fetch(request);
	return withHeaders(page, { Vary: 'Accept', Link: ALTERNATES });
}

export default createWorker({ ...server, site: true, fetch: serveSite });
