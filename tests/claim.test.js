// checkClaim is the one claim checker behind the page, the REST API and the MCP
// server. Each verdict is pinned here with real chain data (the block 170
// signature), honest signatures from throwaway keys, and forged ones.
import { describe, it, expect } from 'vitest';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import {
	SATOSHI_KEYS,
	SIGHASH_ONE,
	ClaimInputError,
	bitcoinMessageHash,
	checkClaim,
	forgeEcdsa,
	parseSecpPublicKey,
	replayExample,
	sha256Int,
	toHex32,
} from '../src/core.js';

const genesis = SATOSHI_KEYS.find((k) => k.id === 'block0');
const block9 = SATOSHI_KEYS.find((k) => k.id === 'block9');
const replay = replayExample();
const replaySig = toHex32(replay.r) + toHex32(replay.s);

const secretKey = hexToBytes('11'.repeat(32));
const pub = bytesToHex(secp256k1.getPublicKey(secretKey, true));
const signZ = (z) => bytesToHex(secp256k1.sign(hexToBytes(toHex32(z)), secretKey, { prehash: false }));

describe('checkClaim', () => {
	it('accepts a genuine signed-message signature and says what it does not prove', () => {
		const message = 'I control this key, 2026-12-13';
		const v = checkClaim({ publicKey: pub, signature: signZ(bitcoinMessageHash(message)), message });
		expect(v.verdict).toBe('genuine');
		expect(v.tone).toBe('success');
		expect(v.checks).toEqual({ signedMessageFormat: true, plainSha256: false });
		expect(v.detail).toMatch(/signed-message format/);
		expect(v.note).toMatch(/not identity/);
		expect(v.key).toBeNull();
	});

	it('accepts a signature over the plain SHA-256 of the message', () => {
		const message = 'plain hash';
		const v = checkClaim({ publicKey: pub, signature: signZ(sha256Int(message)), message });
		expect(v.verdict).toBe('genuine');
		expect(v.checks).toEqual({ signedMessageFormat: false, plainSha256: true });
	});

	it('rejects a genuine signature presented with a different message', () => {
		const v = checkClaim({ publicKey: pub, signature: signZ(bitcoinMessageHash('one')), message: 'two' });
		expect(v.verdict).toBe('invalid');
		expect(v.tone).toBe('danger');
	});

	it('flags the block 170 signature as a replay, against a message or its own hash', () => {
		const asMessage = checkClaim({ publicKey: block9.pubkey, signature: replaySig, message: 'I am Satoshi Nakamoto' });
		expect(asMessage.verdict).toBe('replayed');
		expect(asMessage.replay).toEqual({ txid: replay.txid, height: 170, url: `https://mempool.space/tx/${replay.txid}` });
		expect(asMessage.key.id).toBe('block9');
		expect(asMessage.note).toMatch(/^The key is Satoshi's Block 9 key\./);

		const asHash = checkClaim({ publicKey: block9.pubkey, signature: replaySig, hash: toHex32(replay.z) });
		expect(asHash.verdict).toBe('replayed');
		expect(asHash.checks.hash).toBe(true);
	});

	it('recognises the replay in the high-S form too', () => {
		const highS = toHex32(replay.r) + toHex32(secp256k1.Point.Fn.ORDER - replay.s);
		expect(checkClaim({ publicKey: block9.pubkey, signature: highS, message: 'x' }).verdict).toBe('replayed');
	});

	it('calls a forged hash-only signature valid and worthless', () => {
		const f = forgeEcdsa(parseSecpPublicKey(genesis.pubkey));
		const v = checkClaim({ publicKey: genesis.pubkey, signature: toHex32(f.r) + toHex32(f.s), hash: toHex32(f.z) });
		expect(v.verdict).toBe('valid-hash-only');
		expect(v.title).toBe('Valid, and it proves nothing');
		expect(v.key.label).toBe('Genesis block');
		// The same forgery fails the moment a real message is required.
		const m = checkClaim({ publicKey: genesis.pubkey, signature: toHex32(f.r) + toHex32(f.s), message: 'I am Satoshi' });
		expect(m.verdict).toBe('invalid');
	});

	it('names the SIGHASH_SINGLE constant', () => {
		const v = checkClaim({ publicKey: pub, signature: signZ(SIGHASH_ONE), hash: toHex32(SIGHASH_ONE) });
		expect(v.verdict).toBe('sighash-single');
	});

	it('accepts DER and signmessage base64 signatures', () => {
		const message = 'formats';
		const compact = signZ(bitcoinMessageHash(message));
		const sig = secp256k1.Signature.fromBytes(hexToBytes(compact), 'compact');
		const der = bytesToHex(sig.toBytes('der'));
		expect(checkClaim({ publicKey: pub, signature: der, message }).signatureFormat).toBe('DER hex');
		const b64 = btoa(String.fromCharCode(31, ...hexToBytes(compact)));
		const v = checkClaim({ publicKey: pub, signature: b64, message });
		expect(v.signatureFormat).toBe('signmessage base64');
		expect(v.verdict).toBe('genuine');
	});

	it('reports which input is wrong', () => {
		const field = (args) => {
			try {
				checkClaim(args);
			} catch (e) {
				expect(e).toBeInstanceOf(ClaimInputError);
				return e.field;
			}
			throw new Error('expected a ClaimInputError');
		};
		expect(field({ publicKey: 'nope', signature: replaySig, message: 'm' })).toBe('publicKey');
		expect(field({ publicKey: pub, signature: 'zz', message: 'm' })).toBe('signature');
		expect(field({ publicKey: pub, signature: replaySig })).toBe('message');
		expect(field({ publicKey: pub, signature: replaySig, hash: 'xyz' })).toBe('hash');
	});
});
