/**
 * MCP server and API definition: the lab's checks as tools for agents.
 *
 * Every tool is a thin wrapper over src/core.js, the same code the page runs,
 * so the page, the REST API (worker/index.js) and the stdio MCP server
 * (bin/mcp.js) can never give different verdicts. All tools are pure
 * computation: no network, no keys held, nothing stored.
 */
import { defineServer, ToolError } from '@nirholas/agent-api-kit';
import pkg from '../package.json' with { type: 'json' };
import site from '../content/site.json' with { type: 'json' };
import faq from '../content/faq.json' with { type: 'json' };
import {
	SATOSHI_KEYS,
	FORGERY_METHODS,
	ClaimInputError,
	checkClaim,
	parseSecpPublicKey,
	forgeEcdsa,
	verifyEcdsaHash,
	nobleVerifyHash,
	derHex,
	toHex32,
	bitcoinMessageHash,
	sha256Int,
	replayExample,
	sighashSingleDemo,
	decodeSolanaAddress,
	attemptEd25519Forgery,
	DEFAULT_SOLANA_ADDRESS,
} from './core.js';

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
// Random output (fresh scalars or keys on every call), but still no side effects.
const READ_ONLY_RANDOM = { ...READ_ONLY, idempotentHint: false };
const hex = (n) => '0x' + toHex32(n);
const KEY_IDS = SATOSHI_KEYS.map((k) => k.id);

const keyInput = {
	publicKey: {
		type: 'string',
		maxLength: 200,
		description: 'secp256k1 public key in hex: 65-byte uncompressed (04...) or 33-byte compressed (02.../03...).',
	},
	satoshiKey: {
		type: 'string',
		enum: KEY_IDS,
		description: "Use one of Satoshi's early keys instead of publicKey: block0 (genesis), block1 or block9.",
	},
};

/** Resolve publicKey or satoshiKey to { hex, label }. */
function resolveKey({ publicKey, satoshiKey }) {
	if (publicKey && satoshiKey) throw new ToolError('Give publicKey or satoshiKey, not both.');
	const preset = satoshiKey ? SATOSHI_KEYS.find((k) => k.id === satoshiKey) : null;
	const keyHex = preset ? preset.pubkey : publicKey;
	if (!keyHex) throw new ToolError('Give publicKey (hex) or satoshiKey (block0, block1 or block9).');
	return { keyHex, preset };
}

const keySummary = (k) => ({ id: k.id, label: k.label, height: k.height, time: k.time, coinbaseTxid: k.coinbaseTxid, publicKey: k.pubkey, status: k.status });

const tools = [
	{
		name: 'check_signature_claim',
		title: 'Check a "signed by Satoshi" claim',
		description:
			'Judge a claimed signature from a Bitcoin key, typically a "proof I am Satoshi": give the public key (or one of Satoshi\'s early keys), the signature (r||s hex, DER hex or Bitcoin Core signmessage base64) and either the exact message or, if that is all the claimant gave, the 32-byte hash. Returns a verdict: genuine (signs this message), replayed (a real signature already public on chain, reposted), sighash-single (signs the SIGHASH_SINGLE constant, no message), valid-hash-only (verifies against a bare hash, which anyone can forge for any key) or invalid. Verified with @noble/curves.',
		inputSchema: {
			type: 'object',
			properties: {
				...keyInput,
				signature: { type: 'string', minLength: 1, maxLength: 400, description: 'The signature as posted: 128 hex chars (r then s), DER hex, or 65-byte base64 from signmessage.' },
				message: { type: 'string', maxLength: 10000, description: 'The exact message that was signed, character for character.' },
				hash: { type: 'string', maxLength: 66, description: 'Only when no message was given: the hash z the signature is said to sign, up to 64 hex chars.' },
			},
			required: ['signature'],
			additionalProperties: false,
		},
		outputSchema: {
			type: 'object',
			properties: {
				verdict: { type: 'string', enum: ['genuine', 'replayed', 'sighash-single', 'valid-hash-only', 'invalid'] },
				tone: { type: 'string', enum: ['success', 'warn', 'danger'] },
				title: { type: 'string' },
				detail: { type: 'string' },
				note: { type: ['string', 'null'] },
				mode: { type: 'string', enum: ['message', 'hash'] },
				signatureFormat: { type: 'string' },
				key: { type: ['object', 'null'], description: "Set when the key is one of Satoshi's early keys." },
				replay: { type: ['object', 'null'], description: 'Set when this exact signature is already on chain.' },
				checks: { type: 'object' },
			},
			required: ['verdict', 'title', 'detail', 'mode'],
		},
		annotations: READ_ONLY,
		handler(args) {
			const { keyHex } = resolveKey(args);
			if (args.message && args.hash) throw new ToolError('Give message or hash, not both. Prefer the message: a hash on its own proves nothing.');
			try {
				const v = checkClaim({ publicKey: keyHex, signature: args.signature, message: args.message, hash: args.hash });
				return { data: v, text: [`${v.title} (${v.verdict})`, v.detail, v.note].filter(Boolean).join('\n\n') };
			} catch (e) {
				if (e instanceof ClaimInputError) throw new ToolError(`${e.field}: ${e.message}`);
				throw e;
			}
		},
	},
	{
		name: 'forge_hash_only_signature',
		title: 'Forge a hash-only ECDSA signature',
		description:
			'Demonstrate why a signature over a bare hash proves nothing: produce (r, s, z) that verifies against any secp256k1 public key, Satoshi\'s genesis key included, without the private key, using R = aG + bP (two-scalar) or R = P + aG (one-scalar). Returns the forgery, both verifications (textbook math and @noble/curves) and a check showing it fails against a real signed message. It cannot sign a message of your choice; that is the point.',
		inputSchema: {
			type: 'object',
			properties: {
				...keyInput,
				method: { type: 'string', enum: Object.keys(FORGERY_METHODS), default: 'two-scalar' },
				message: { type: 'string', maxLength: 1000, default: 'I am Satoshi Nakamoto', description: 'A statement to show the forgery does not sign.' },
			},
			additionalProperties: false,
		},
		annotations: READ_ONLY_RANDOM,
		handler(args) {
			const { keyHex, preset } = resolveKey({ publicKey: args.publicKey, satoshiKey: args.satoshiKey ?? (args.publicKey ? undefined : 'block0') });
			let P;
			try {
				P = parseSecpPublicKey(keyHex);
			} catch (e) {
				throw new ToolError(e.message);
			}
			const f = forgeEcdsa(P, { method: args.method });
			const math = verifyEcdsaHash({ z: f.z, r: f.r, s: f.s, P }).valid;
			const noble = nobleVerifyHash({ z: f.z, r: f.r, s: f.s, P });
			const overMessage = nobleVerifyHash({ z: bitcoinMessageHash(args.message), r: f.r, s: f.s, P });
			const data = {
				key: preset ? keySummary(preset) : { publicKey: keyHex },
				method: args.method,
				construction: FORGERY_METHODS[args.method].summary,
				r: hex(f.r),
				s: hex(f.s),
				z: hex(f.z),
				signatureHex: toHex32(f.r) + toHex32(f.s),
				der: derHex(f.r, f.s),
				verifiesAgainstHash: { textbookMath: math, nobleCurves: noble },
				verifiesAgainstMessage: { message: args.message, signedMessageFormat: overMessage },
				explanation:
					'This verifies only because the forger picked z after picking r and s. Nobody can turn z back into a message, so it signs nothing. Real proof is a signature over a fresh message chosen by someone else, or coins moving on chain.',
			};
			return {
				data,
				text: `Forged against ${preset ? `Satoshi's ${preset.label} key` : 'the given key'} (${args.method}):\nr = ${data.r}\ns = ${data.s}\nz = ${data.z}\nVerifies against z: ${noble}. Verifies against "${args.message}": ${overMessage}.\n\n${data.explanation}`,
			};
		},
	},
	{
		name: 'list_satoshi_keys',
		title: "List Satoshi's early keys",
		description: "Satoshi Nakamoto's public keys from the coinbase outputs of blocks 0, 1 and 9, with block time, coinbase txid and whether the coins ever moved. Real chain data, embedded.",
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: READ_ONLY,
		handler: () => {
			const keys = SATOSHI_KEYS.map(keySummary);
			return { data: { keys }, text: keys.map((k) => `${k.label} (${k.id}, ${k.time}): ${k.publicKey}\n  ${k.status}`).join('\n') };
		},
	},
	{
		name: 'explain_block170_replay',
		title: 'Explain the block 170 replay',
		description:
			"Rebuild the first person-to-person bitcoin payment (block 170, Satoshi to Hal Finney, January 2009) from the raw transaction: extract Satoshi's real signature, recompute the digest it signs and verify it against the block 9 key. Shows why reposting this genuine signature proves nothing about the poster.",
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: READ_ONLY,
		handler: () => {
			const r = replayExample();
			const data = {
				txid: r.txid,
				height: r.height,
				time: r.time,
				spendsKey: keySummary(r.spends),
				hashType: r.hashType,
				r: hex(r.r),
				s: hex(r.s),
				z: hex(r.z),
				signatureHex: toHex32(r.r) + toHex32(r.s),
				verifies: { textbookMath: r.valid, nobleCurves: r.nobleValid },
				outputs: r.outputs,
				explanation: 'The signature is genuine and verifies, but what it signs is that 2009 transaction. Anyone can copy it out of the block chain; posting it proves nothing about who is posting it.',
			};
			return { data, text: `Block ${data.height} transaction ${data.txid}: Satoshi's signature verifies against the block 9 key (${data.verifies.nobleCurves}).\n${data.explanation}` };
		},
	},
	{
		name: 'demo_sighash_single_bug',
		title: 'Demonstrate the SIGHASH_SINGLE bug',
		description:
			"Show the legacy Bitcoin SIGHASH_SINGLE bug with throwaway keys: when an input has no matching output, the signed digest is the constant 1, so one signature validates a completely different transaction. Compares the same input signed with SIGHASH_ALL. Nothing touches a real chain.",
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: READ_ONLY_RANDOM,
		handler: () => {
			const d = sighashSingleDemo();
			const side = (x) => ({ victimDigest: hex(x.victimDigest), attackerDigest: hex(x.attackerDigest), signature: x.signature, validOnVictim: x.validOnVictim, validOnAttacker: x.validOnAttacker });
			const data = { throwawayPublicKey: d.pubkey, victimTxid: d.victimTxid, attackerTxid: d.attackerTxid, sighashSingle: side(d.single), sighashAll: side(d.all) };
			return {
				data,
				text: `SIGHASH_SINGLE: digest ${data.sighashSingle.victimDigest} on both transactions; the victim's signature is valid on the attacker's transaction: ${data.sighashSingle.validOnAttacker}.\nSIGHASH_ALL: digests differ; valid on the attacker's transaction: ${data.sighashAll.validOnAttacker}.`,
			};
		},
	},
	{
		name: 'try_solana_forgery',
		title: 'Try the forgery against a Solana key',
		description:
			"Run the same forger's move against an Ed25519 (Solana) address and show it fails: Ed25519 hashes R, the key and the message together, so the forger cannot pick the hash. Also reports whether the address is an on-curve wallet key, a small-order point or an off-curve program-derived address.",
		inputSchema: {
			type: 'object',
			properties: {
				address: { type: 'string', minLength: 32, maxLength: 44, default: DEFAULT_SOLANA_ADDRESS, description: 'Solana address (base58).' },
				message: { type: 'string', maxLength: 1000, default: 'I am Satoshi Nakamoto' },
			},
			additionalProperties: false,
		},
		annotations: READ_ONLY_RANDOM,
		handler({ address, message }) {
			let bytes;
			try {
				bytes = decodeSolanaAddress(address);
			} catch (e) {
				throw new ToolError(e.message);
			}
			const a = attemptEd25519Forgery(bytes, message);
			if (a.offCurve) {
				const data = { address, kind: 'off-curve', verifies: false, explanation: 'This address is not an Ed25519 point: a program-derived address, which has no private key and cannot sign at all.' };
				return { data, text: data.explanation };
			}
			if (a.smallOrder) {
				const data = { address, kind: 'small-order', verifies: false, explanation: 'This address is a small-order point (the all-zero System Program id is one), so it is not a meaningful test of the forgery.' };
				return { data, text: data.explanation };
			}
			const data = {
				address,
				kind: 'wallet key',
				message,
				forgerK: hex(a.k),
				verifierK: hex(a.kVerifier),
				signature: a.signature,
				verifies: a.valid,
				explanation: 'The forger chose k before R existed; the verifier computes k = SHA-512(R || A || M) mod L from R itself, so the two never match. No hash-only shortcut exists for Ed25519.',
			};
			return { data, text: `Forged signature verifies: ${a.valid}. The forger's k and the verifier's k differ.\n${data.explanation}` };
		},
	},
	{
		name: 'bitcoin_message_hash',
		title: 'Hash a message as Bitcoin signmessage does',
		description: "Compute the digest Bitcoin Core's signmessage/verifymessage sign for a message (double SHA-256 of the 'Bitcoin Signed Message:\\n' prefix and the message, each length-prefixed), plus the plain SHA-256.",
		inputSchema: { type: 'object', properties: { message: { type: 'string', maxLength: 10000 } }, required: ['message'], additionalProperties: false },
		annotations: READ_ONLY,
		handler: ({ message }) => {
			const data = { message, signedMessageHash: hex(bitcoinMessageHash(message)), sha256: hex(sha256Int(message)) };
			return { data, text: `signmessage digest: ${data.signedMessageHash}\nplain SHA-256: ${data.sha256}` };
		},
	},
];

const guideUrl = `${site.url}/llms-full.txt`;

export default defineServer({
	name: 'forge-satoshi-genesis-signature',
	title: site.name,
	version: pkg.version,
	description: 'Check "signed by Satoshi" claims and see why hash-only ECDSA signatures prove nothing: claim checker, forgery, block 170 replay, SIGHASH_SINGLE and Ed25519 demos.',
	instructions:
		'Use check_signature_claim whenever someone presents a signature as proof of owning a Bitcoin key, especially Satoshi Nakamoto\'s. Always ask for the exact message; a bare hash proves nothing (forge_hash_only_signature shows why). A genuine verdict proves control of the key at signing time, not identity. list_satoshi_keys gives the real early keys. All tools are pure computation with no network access.',
	homepage: site.url,
	repository: 'https://github.com/nirholas/forge-satoshi-genesis-signature',
	npm: pkg.name,
	license: pkg.license,
	tools,
	resources: [
		{
			uri: `${site.url}/faq`,
			name: 'faq',
			title: 'FAQ',
			description: 'Questions and answers about forged Satoshi signatures, replay and real proof.',
			mimeType: 'text/markdown',
			read: () => faq.map(({ q, a }) => `## ${q}\n\n${a}`).join('\n\n'),
		},
		{
			uri: `${site.url}/satoshi-keys.json`,
			name: 'satoshi-keys',
			title: "Satoshi's early keys",
			description: 'Blocks 0, 1 and 9 coinbase public keys with status.',
			mimeType: 'application/json',
			read: () => JSON.stringify(SATOSHI_KEYS.map(keySummary), null, 2),
		},
	],
	prompts: [
		{
			name: 'assess-satoshi-claim',
			title: 'Assess a "proof I am Satoshi"',
			description: 'Walk through a claimed Satoshi signature and say what, if anything, it proves.',
			arguments: [{ name: 'claim', description: 'The claim as posted: key, signature, message or hash, and any context.', required: true }],
			render: ({ claim }) => [
				{
					role: 'user',
					content: {
						type: 'text',
						text: `Someone posted this as proof of being Satoshi Nakamoto (or of owning one of his keys):\n\n${claim}\n\nExtract the public key (or match it to list_satoshi_keys), the signature and the message or hash. Run check_signature_claim. Then explain the verdict plainly: if it is only a hash, say anyone can forge that (forge_hash_only_signature shows it); if it is replayed, say it was copied from the chain; if genuine, say it proves control of the key when signed, not identity, and that a fresh challenge message or moving the coins would be stronger proof. Full background: ${guideUrl}`,
					},
				},
			],
		},
	],
});
