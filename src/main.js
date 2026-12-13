/**
 * Page controller. All math lives in ./core.js; this file
 * only reads the form controls and renders what the core returns.
 */
import {
	SATOSHI_KEYS,
	FORGERY_METHODS,
	parseSecpPublicKey,
	forgeEcdsa,
	verifyEcdsaHash,
	nobleVerifyHash,
	derHex,
	toLowS,
	toHex32,
	bitcoinMessageHash,
	sha256Int,
	replayExample,
	sighashSingleDemo,
	decodeSolanaAddress,
	attemptEd25519Forgery,
	DEFAULT_SOLANA_ADDRESS,
	checkClaim,
	ClaimInputError,
} from './core.js';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/space-grotesk/latin-600.css';
import '@fontsource/space-grotesk/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-600.css';
import './style.css';

const $ = (id) => document.getElementById(id);
const hex = (n) => '0x' + toHex32(n);

/** Tiny DOM builder: text children become text nodes, so nothing is parsed as HTML. */
function el(tag, attrs = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (k === 'class') node.className = v;
		else node.setAttribute(k, v);
	}
	for (const c of children.flat()) if (c != null && c !== false) node.append(c instanceof Node ? c : String(c));
	return node;
}
const code = (t) => el('code', {}, t);
const mono = (t) => el('span', { class: 'lab-mono' }, t);

// ── Bench ────────────────────────────────────────────────────────────────────

const state = { forgery: null, P: null, pubHex: '' };

function currentKey() {
	const sel = $('lab-key');
	if (sel.value !== 'custom') {
		const k = SATOSHI_KEYS.find((x) => x.id === sel.value);
		return { pubHex: k.pubkey, preset: k };
	}
	return { pubHex: $('lab-custom').value.trim().toLowerCase().replace(/^0x/, ''), preset: null };
}

function setKeyNote(preset, error) {
	const note = $('lab-keynote');
	note.replaceChildren();
	note.dataset.state = error ? 'error' : '';
	if (error) return note.append(error);
	if (!preset) return note.append('Your own key. The forgery works on any secp256k1 public key.');
	note.append(
		el('strong', {}, `${preset.label}, ${new Date(preset.time).toUTCString().replace(' GMT', ' UTC')}. `),
		preset.status + ' ',
		el('a', { href: `https://mempool.space/tx/${preset.coinbaseTxid}`, rel: 'noopener', target: '_blank' }, 'View the coinbase'),
	);
}

function forge() {
	const { pubHex, preset } = currentKey();
	let P;
	try {
		P = parseSecpPublicKey(pubHex);
	} catch (err) {
		setKeyNote(null, err.message);
		return;
	}
	setKeyNote(preset);
	const method = document.querySelector('input[name="lab-method"]:checked').value;
	state.P = P;
	state.pubHex = pubHex;
	state.forgery = forgeEcdsa(P, { method });
	renderBench();
}

function renderBench() {
	const f = state.forgery;
	const P = state.P;
	$('lab-method-tag').textContent = `${FORGERY_METHODS[f.method].label}, after ${FORGERY_METHODS[f.method].credit}`;
	$('lab-v-pub').replaceChildren(mono(state.pubHex));
	$('lab-v-r').replaceChildren(mono(hex(f.r)));
	$('lab-v-s').replaceChildren(
		mono(hex(f.s)),
		f.s !== toLowS(f.s) ? el('span', { class: 'lab-aside' }, 'High-S. The DER below uses n - s, which verifies too and is what Bitcoin relays.') : null,
	);
	$('lab-v-z').replaceChildren(mono(hex(f.z)));
	$('lab-v-der').replaceChildren(mono(derHex(f.r, f.s)));

	const a = verifyEcdsaHash({ z: f.z, r: f.r, s: f.s, P });
	$('lab-va-math').replaceChildren(
		el('li', {}, code('u1 = z / s'), ' = ', mono(hex(a.u1)), el('span', { class: 'lab-eq' }, a.u1 === f.a ? 'the forger\'s a' : '')),
		el('li', {}, code('u2 = r / s'), ' = ', mono(hex(a.u2)), el('span', { class: 'lab-eq' }, a.u2 === f.b ? (f.b === 1n ? 'exactly 1' : 'the forger\'s b') : '')),
		el('li', {}, code('x(u1·G + u2·P)'), ' = ', mono(hex(a.x)), el('span', { class: 'lab-eq' }, a.valid ? 'equals r' : 'does not equal r')),
	);
	renderClaim();
	steps();
}

function renderClaim() {
	const f = state.forgery;
	if (!f) return;
	const msg = $('lab-claim').value;
	const zMsg = bitcoinMessageHash(msg);
	const zRaw = sha256Int(msg);
	const b = verifyEcdsaHash({ z: zMsg, r: f.r, s: f.s, P: state.P });
	const rawOk = verifyEcdsaHash({ z: zRaw, r: f.r, s: f.s, P: state.P }).valid;
	$('lab-vb-math').replaceChildren(
		el('li', {}, code('z = signed-message hash'), ' = ', mono(hex(zMsg))),
		el('li', {}, code('x(u1·G + u2·P)'), ' = ', mono(b.x != null ? hex(b.x) : 'infinity'), el('span', { class: 'lab-eq lab-eq-bad' }, b.valid ? 'equals r' : 'does not equal r')),
		el('li', {}, `Plain SHA-256 of the message: ${rawOk ? 'verifies' : 'also rejected'}.`),
	);
	const nobleHash = nobleVerifyHash({ z: f.z, r: f.r, s: f.s, P: state.P });
	const nobleMsg = nobleVerifyHash({ z: zMsg, r: f.r, s: f.s, P: state.P });
	$('lab-proof-line').replaceChildren(
		'Checked twice: by the math shown here, and by ',
		code('@noble/curves'),
		` secp256k1.verify, which returned ${nobleHash} for the hash and ${nobleMsg} for the message.`,
	);
}

function steps() {
	const f = state.forgery;
	const two = f.method === 'two-scalar';
	const items = two
		? [
				['Pick two random numbers', ['a = ', mono(hex(f.a)), el('br'), 'b = ', mono(hex(f.b))]],
				['Combine them with the public key', [code('R = a·G + b·P'), '. No private key needed: P is public.']],
				['Take r from R', [code('r = R.x mod n'), ' = ', mono(hex(f.r))]],
				['Choose s so the verifier gets b back', [code('s = r / b'), ' = ', mono(hex(f.s))]],
				['Choose z so the verifier gets a back', [code('z = r·a / b'), ' = ', mono(hex(f.z))]],
				['The verifier rebuilds R', [code('u1 = z/s = a'), ', ', code('u2 = r/s = b'), ', so ', code('u1·G + u2·P = R'), ' and its x is r. Valid.']],
			]
		: [
				['Pick one random number', ['a = ', mono(hex(f.a))]],
				['Add it to the public key', [code('R = a·G + P'), '. Again, P is public.']],
				['Take r from R', [code('r = R.x mod n'), ' = ', mono(hex(f.r))]],
				['Set s equal to r', [code('s = r'), ', so the verifier gets ', code('u2 = r/s = 1'), '.']],
				['Set z to r times a', [code('z = r·a'), ' = ', mono(hex(f.z))]],
				['The verifier rebuilds R', [code('u1 = z/s = a'), ', ', code('u2 = 1'), ', so ', code('u1·G + u2·P = a·G + P = R'), '. Valid.']],
			];
	$('lab-steps').replaceChildren(...items.map(([h, body]) => el('li', {}, el('h3', {}, h), el('p', {}, ...body))));
}

// ── Replay and SIGHASH_SINGLE ───────────────────────────────────────────────

const replay = replayExample();

function renderReplay() {
	const row = (k, ...v) => el('div', {}, el('dt', {}, k), el('dd', {}, ...v));
	$('lab-replay').replaceChildren(
		row('Transaction', el('a', { href: `https://mempool.space/tx/${replay.txid}`, rel: 'noopener', target: '_blank', class: 'lab-mono' }, replay.txid)),
		row('Spends', `${replay.spends.label} coinbase, 50 BTC`),
		row('Pays', `${replay.outputs[0].btc} BTC to Hal Finney, ${replay.outputs[1].btc} BTC back as change`),
		row('r', mono(hex(replay.r))),
		row('s', mono(hex(replay.s))),
		row('Signed hash', mono(hex(replay.z)), el('span', { class: 'lab-aside' }, 'Recomputed here from the raw transaction (legacy sighash, ALL).')),
		row('Verdict', el('span', { class: 'lab-pill', 'data-state': replay.valid && replay.nobleValid ? 'success' : 'danger' }, replay.valid && replay.nobleValid ? 'Genuine, for that transaction' : 'Failed')),
	);
}

const pill = (ok, validState, badText = 'Rejected', okText = 'Valid') =>
	el('span', { class: 'lab-pill', 'data-state': ok ? validState : 'danger' }, ok ? okText : badText);

function renderSingle() {
	const d = sighashSingleDemo();
	// A valid SIGHASH_SINGLE signature is the quirk (warn); a valid SIGHASH_ALL one is a normal, honest signature (success).
	const col = (title, sub, x, validState) =>
		el(
			'div',
			{ class: 'lab-single-col' },
			el('h4', {}, title),
			el('p', { class: 'lab-aside' }, sub),
			el('dl', { class: 'lab-vals lab-vals-compact' },
				el('div', {}, el('dt', {}, 'Victim digest'), el('dd', {}, mono(hex(x.victimDigest)))),
				el('div', {}, el('dt', {}, 'Attacker digest'), el('dd', {}, mono(hex(x.attackerDigest)))),
				el('div', {}, el('dt', {}, 'Victim tx'), el('dd', {}, pill(x.validOnVictim, validState))),
				el('div', {}, el('dt', {}, 'Attacker tx'), el('dd', {}, pill(x.validOnAttacker, validState, 'Rejected', 'Valid: same signature'))),
			),
		);
	$('lab-single').replaceChildren(
		el('p', { class: 'lab-aside' }, 'Throwaway key ', mono(d.pubkey.slice(0, 18) + '...'), ' signs input 1 of a victim transaction with one output. The attacker builds a different transaction that spends the same coin to themselves.'),
		el('div', { class: 'lab-single-grid' },
			col('SIGHASH_SINGLE', 'The quirk: no output 1, so the digest is the constant 1.', d.single, 'warn'),
			col('SIGHASH_ALL', 'The normal case: the digest covers the whole transaction.', d.all, 'success'),
		),
	);
}

// ── Inspector ───────────────────────────────────────────────────────────────

function setResult(box, stateName, title, ...body) {
	box.dataset.state = stateName;
	box.replaceChildren(el('p', { class: 'lab-result-title' }, title), ...body.filter(Boolean).map((b) => (b instanceof Node ? b : el('p', { class: 'lab-result-body' }, b))));
}

function inspectorMode() {
	return document.querySelector('input[name="lab-i-mode"]:checked').value;
}

function syncInspectorMode() {
	const hashMode = inspectorMode() === 'hash';
	$('lab-i-hash-wrap').hidden = !hashMode;
	$('lab-i-msg-wrap').hidden = hashMode;
}

const FIELD_TITLES = { publicKey: 'Check the public key', signature: 'Check the signature', hash: 'Check the hash', message: 'Add the message' };

/** The replay sentence with the transaction linked, built from checkClaim's replay record. */
function replayParagraph(replay) {
	return el(
		'p',
		{ class: 'lab-result-body' },
		'This exact signature is already public: it is in transaction ',
		el('a', { href: replay.url, rel: 'noopener', target: '_blank', class: 'lab-mono' }, replay.txid.slice(0, 16) + '...'),
		`, block ${replay.height}, signed in January 2009. Copying it proves nothing about the person posting it.`,
	);
}

function inspect(e) {
	e?.preventDefault();
	const box = $('lab-result');
	const hashMode = inspectorMode() === 'hash';
	let v;
	try {
		v = checkClaim({
			publicKey: $('lab-i-pub').value,
			signature: $('lab-i-sig').value,
			...(hashMode ? { hash: $('lab-i-hash').value.trim() || ' ' } : { message: $('lab-i-msg').value }),
		});
	} catch (err) {
		if (!(err instanceof ClaimInputError)) throw err;
		const body = err.field === 'message' ? 'Paste the exact message, or switch to "Only a hash" if that is all you were given.' : err.message;
		return setResult(box, 'error', FIELD_TITLES[err.field], body);
	}
	// checkClaim's text names the replay transaction in full; the page links it instead.
	const linked = (text) => (v.replay && text?.startsWith('This exact signature is already public') ? replayParagraph(v.replay) : text);
	const detail = v.verdict === 'valid-hash-only' ? v.detail.replace(' Ask for the message itself.', ' Exhibit A at the top of the page is one. Ask for the message itself.') : v.detail;
	setResult(box, v.tone, v.title, linked(detail), linked(v.note));
}

function loadInspector({ pubHex, sigHex, mode, hash = '', message = '' }) {
	$('lab-i-pub').value = pubHex;
	$('lab-i-sig').value = sigHex;
	document.querySelector(`input[name="lab-i-mode"][value="${mode}"]`).checked = true;
	$('lab-i-hash').value = hash;
	$('lab-i-msg').value = message;
	syncInspectorMode();
	inspect();
	$('inspector').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}

// ── Solana ──────────────────────────────────────────────────────────────────

function solana(e) {
	e?.preventDefault();
	const box = $('lab-s-result');
	let bytes;
	try {
		bytes = decodeSolanaAddress($('lab-s-addr').value);
	} catch (err) {
		return setResult(box, 'error', 'Check the address', err.message);
	}
	const msg = $('lab-s-msg').value;
	const res = attemptEd25519Forgery(bytes, msg);
	if (res.offCurve)
		return setResult(
			box,
			'warn',
			'Off the curve: no private key exists',
			'This address is not an Ed25519 point. It is a program-derived address, which Solana programs sign for through the runtime. No signature over it can exist, forged or genuine.',
		);
	if (res.smallOrder)
		return setResult(
			box,
			'warn',
			'A degenerate point: not a wallet',
			'These bytes decode to a point of tiny order, like the all-zero System Program id. No keypair produces such an address, and a strict verifier refuses it as a public key. It is a program id, not something anyone signs for.',
		);
	const list = el(
		'ul',
		{ class: 'lab-math' },
		el('li', {}, 'Forger picks ', code('s'), ' = ', mono(hex(res.s))),
		el('li', {}, 'Forger picks ', code('k'), ' = ', mono(hex(res.k))),
		el('li', {}, 'Forger sets ', code('R = s·B - k·A'), ' = ', mono('0x' + res.R)),
		el('li', {}, 'Verifier computes ', code('k = SHA-512(R || A || M) mod L'), ' = ', mono(hex(res.kVerifier)), el('span', { class: 'lab-eq lab-eq-bad' }, res.kVerifier === res.k ? 'matches' : 'does not match')),
	);
	return setResult(
		box,
		res.valid ? 'success' : 'danger',
		res.valid ? 'Accepted (this should never happen)' : 'Rejected by ed25519.verify',
		list,
		'The verifier, not the forger, decides k. The verdict comes from @noble/curves ed25519.verify in strict RFC 8032 mode.',
	);
}

// ── Wiring ──────────────────────────────────────────────────────────────────

async function copy(btn, text) {
	const label = btn.textContent;
	try {
		await navigator.clipboard.writeText(text);
		btn.textContent = 'Copied';
	} catch {
		btn.textContent = 'Copy blocked by the browser';
	}
	setTimeout(() => (btn.textContent = label), 1400);
}

function init() {
	const sel = $('lab-key');
	sel.replaceChildren(
		...SATOSHI_KEYS.map((k) => el('option', { value: k.id }, `${k.label} (${k.time.slice(0, 10)})`)),
		el('option', { value: 'custom' }, 'Any other key...'),
	);
	sel.addEventListener('change', () => {
		$('lab-custom-wrap').hidden = sel.value !== 'custom';
		if (sel.value === 'custom') $('lab-custom').focus();
		else forge();
	});
	$('lab-custom').addEventListener('change', forge);
	$('lab-custom').addEventListener('keydown', (e) => e.key === 'Enter' && forge());
	document.querySelectorAll('input[name="lab-method"]').forEach((r) => r.addEventListener('change', forge));
	$('lab-forge').addEventListener('click', forge);
	$('lab-claim').addEventListener('input', renderClaim);

	document.querySelectorAll('[data-copy]').forEach((btn) =>
		btn.addEventListener('click', () => {
			const f = state.forgery;
			const text = { sig: toHex32(f.r) + toHex32(f.s), der: derHex(f.r, f.s), z: toHex32(f.z) }[btn.dataset.copy];
			copy(btn, text);
		}),
	);

	$('lab-to-inspector').addEventListener('click', () =>
		loadInspector({ pubHex: state.pubHex, sigHex: toHex32(state.forgery.r) + toHex32(state.forgery.s), mode: 'hash', hash: toHex32(state.forgery.z) }),
	);
	$('lab-replay-load').addEventListener('click', () =>
		loadInspector({ pubHex: replay.spends.pubkey, sigHex: toHex32(replay.r) + toHex32(replay.s), mode: 'message', message: 'I am Satoshi Nakamoto' }),
	);

	$('lab-single-run').addEventListener('click', renderSingle);
	document.querySelectorAll('input[name="lab-i-mode"]').forEach((r) => r.addEventListener('change', syncInspectorMode));
	$('lab-inspector').addEventListener('submit', inspect);
	$('lab-i-clear').addEventListener('click', () => {
		$('lab-inspector').reset();
		syncInspectorMode();
		setResult($('lab-result'), 'idle', 'Nothing checked yet', 'Paste a claim above, or load Exhibit A or the block 170 signature with the buttons in the sections above.');
	});

	$('lab-s-addr').value = DEFAULT_SOLANA_ADDRESS;
	$('lab-sol').addEventListener('submit', solana);

	document.addEventListener('keydown', (e) => {
		if (e.key.toLowerCase() !== 'f' || e.metaKey || e.ctrlKey || e.altKey) return;
		if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
		e.preventDefault();
		forge();
	});

	forge();
	renderReplay();
	renderSingle();
	solana();
}

init();
