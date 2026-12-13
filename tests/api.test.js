// The agent API: worker/index.js serving src/server.js through
// @nirholas/agent-api-kit, in-process, plus the stdio MCP server in bin/mcp.js.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import worker from '../worker/index.js';
import server from '../src/server.js';
import { SATOSHI_KEYS, replayExample, toHex32 } from '../src/core.js';

const site = JSON.parse(readFileSync(new URL('../content/site.json', import.meta.url), 'utf8'));
const ORIGIN = site.url;
const block9 = SATOSHI_KEYS.find((k) => k.id === 'block9');
const replay = replayExample();

// The asset server stand-in: echoes the path so tests can see what reached it.
const env = {
	ASSETS: { fetch: async (req) => new Response(`asset:${new URL(req.url).pathname}`, { headers: { 'content-type': 'text/plain' } }) },
	PAYTO_BASE: '0x40208E14679658Fcfbf780572A4ca7D352d46c73',
	FACILITATOR_URL: 'https://facilitator.invalid',
};
const call = (path, init) => worker.fetch(new Request(ORIGIN + path, init), env, { waitUntil() {} });
const post = (path, body) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const rpc = async (method, params) =>
	(await (await call('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', 'mcp-protocol-version': '2025-11-25' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;

describe('REST API', () => {
	it('checks a claim: the block 170 signature is a replay', async () => {
		const r = await post('/v1/tools/check_signature_claim', { satoshiKey: 'block9', signature: toHex32(replay.r) + toHex32(replay.s), message: 'I am Satoshi Nakamoto' });
		expect(r.status).toBe(200);
		const v = await r.json();
		expect(v.verdict).toBe('replayed');
		expect(v.replay.txid).toBe(replay.txid);
	});

	it('rejects ambiguous or missing input with a 422 and a reason', async () => {
		const both = await post('/v1/tools/check_signature_claim', { satoshiKey: 'block9', publicKey: block9.pubkey, signature: 'ab', message: 'x' });
		expect(both.status).toBe(422);
		expect((await both.json()).error).toMatch(/not both/);
		const noMsg = await post('/v1/tools/check_signature_claim', { satoshiKey: 'block9', signature: toHex32(replay.r) + toHex32(replay.s) });
		expect((await noMsg.json()).error).toMatch(/^message:/);
		const unknown = await post('/v1/tools/check_signature_claim', { signature: 'ab', extra: 1 });
		expect(unknown.status).toBe(400);
	});

	it('forges against the genesis key by default and shows it signs no message', async () => {
		const f = await (await post('/v1/tools/forge_hash_only_signature', {})).json();
		expect(f.key.id).toBe('block0');
		expect(f.verifiesAgainstHash).toEqual({ textbookMath: true, nobleCurves: true });
		expect(f.verifiesAgainstMessage.signedMessageFormat).toBe(false);
	});

	it('serves read-only tools over GET', async () => {
		const keys = await (await call('/v1/tools/list_satoshi_keys')).json();
		expect(keys.keys.map((k) => k.id)).toEqual(['block0', 'block1', 'block9']);
		const h = await (await call('/v1/tools/bitcoin_message_hash?message=hello')).json();
		expect(h.signedMessageHash).toMatch(/^0x[0-9a-f]{64}$/);
	});

	it('runs the demos', async () => {
		expect((await (await post('/v1/tools/explain_block170_replay', {})).json()).verifies.nobleCurves).toBe(true);
		const single = await (await post('/v1/tools/demo_sighash_single_bug', {})).json();
		expect(single.sighashSingle.validOnAttacker).toBe(true);
		expect(single.sighashAll.validOnAttacker).toBe(false);
		const sol = await (await post('/v1/tools/try_solana_forgery', {})).json();
		expect(sol.kind).toBe('wallet key');
		expect(sol.verifies).toBe(false);
	});
});

describe('MCP over HTTP', () => {
	it('lists every tool with schemas and annotations', async () => {
		const { tools } = await rpc('tools/list', {});
		expect(tools.map((t) => t.name).sort()).toEqual(server.tools.map((t) => t.name).sort());
		for (const t of tools) {
			expect(t.description.length).toBeGreaterThan(40);
			expect(t.inputSchema.type).toBe('object');
			expect(t.annotations.readOnlyHint).toBe(true);
		}
	});

	it('serves the FAQ resource and the prompt', async () => {
		const res = await rpc('resources/read', { uri: `${site.url}/faq` });
		expect(res.contents[0].text).toMatch(/^## /);
		const p = await rpc('prompts/get', { name: 'assess-satoshi-claim', arguments: { claim: 'sig 30440220...' } });
		expect(p.messages[0].content.text).toMatch(/check_signature_claim/);
	});
});

describe('site and API share one Worker', () => {
	it('leaves the site its own files', async () => {
		for (const p of ['/', '/llms.txt', '/robots.txt', '/og.png']) expect(await (await call(p)).text()).toBe(`asset:${p}`);
	});

	it('still answers markdown on the page URL', async () => {
		expect(await (await call('/', { headers: { Accept: 'text/markdown' } })).text()).toBe('asset:/index.md');
	});

	it('puts the API landing page and its llms.txt under /api', async () => {
		expect(await (await call('/api', { headers: { accept: 'text/html' } })).text()).toMatch(/check_signature_claim/);
		expect(await (await call('/api/llms.txt')).text()).toMatch(/MCP \(Streamable HTTP\): https:\/\/forge-satoshi-genesis-signature\.nirholas\.workers\.dev\/mcp/);
		const oa = await (await call('/openapi.json')).json();
		expect(Object.keys(oa.paths)).toContain('/v1/tools/check_signature_claim');
	});
});

describe('stdio MCP server (bin/mcp.js)', () => {
	it('completes the handshake and checks a claim', async () => {
		const child = spawn(process.execPath, [fileURLToPath(new URL('../bin/mcp.js', import.meta.url))], { stdio: ['pipe', 'pipe', 'pipe'] });
		const lines = [];
		child.stdout.setEncoding('utf8');
		child.stdout.on('data', (d) => lines.push(...d.split('\n').filter(Boolean)));
		const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
		send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
		send({ jsonrpc: '2.0', method: 'notifications/initialized' });
		send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'check_signature_claim', arguments: { satoshiKey: 'block9', signature: toHex32(replay.r) + toHex32(replay.s), message: 'x' } } });
		child.stdin.end();
		const code = await new Promise((r) => child.on('exit', r));
		expect(code).toBe(0);
		const [init, result] = lines.map((l) => JSON.parse(l));
		expect(init.result.serverInfo.name).toBe('forge-satoshi-genesis-signature');
		expect(result.result.structuredContent.verdict).toBe('replayed');
	}, 30_000); // spawning Node can take seconds on a loaded machine
});
