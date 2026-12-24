// Web Push with nothing but WebCrypto: VAPID (RFC 8292) to identify the server to the push
// service, and aes128gcm message encryption (RFC 8291 over RFC 8188) so only the member's browser
// can read what we send. Push services see the endpoint and the size, never the text.
import { z } from "zod";
import { base64url, fromBase64url } from "../lib/crypto.ts";

export type PushTarget = { endpoint: string; p256dh: string; auth: string };

export type VapidKey = {
	privateKey: CryptoKey;
	// Uncompressed P-256 point (65 bytes), base64url: what browsers pass to pushManager.subscribe.
	publicKey: string;
	subject: string;
};

const enc = new TextEncoder();

const jwkSchema = z.object({
	kty: z.literal("EC"),
	crv: z.literal("P-256"),
	d: z.string().min(1),
	x: z.string().min(1),
	y: z.string().min(1),
});
const RECORD_SIZE = 4096;

function concat(...parts: Array<Uint8Array>): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

/**
 * Reads the VAPID key from the VAPID_KEY secret: a P-256 private key as JWK JSON
 * (`npm run vapid` prints one). Null when it's missing or unreadable, which turns push off.
 */
export async function loadVapidKey(
	secret: string | undefined,
	subject: string,
): Promise<VapidKey | null> {
	if (!secret) {
		return null;
	}
	try {
		const parsed = jwkSchema.safeParse(JSON.parse(secret));
		if (!parsed.success) {
			return null;
		}
		const jwk = parsed.data;
		const privateKey = await crypto.subtle.importKey(
			"jwk",
			{ kty: "EC", crv: "P-256", d: jwk.d, x: jwk.x, y: jwk.y },
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["sign"],
		);
		const publicKey = base64url(
			concat(new Uint8Array([4]), fromBase64url(jwk.x), fromBase64url(jwk.y)),
		);
		return { privateKey, publicKey, subject };
	} catch {
		return null;
	}
}

/** The VAPID Authorization header for one push service (the JWT's audience is its origin). */
export async function vapidHeader(
	key: VapidKey,
	endpoint: string,
	now = Date.now(),
): Promise<string> {
	const header = base64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
	const claims = base64url(
		enc.encode(
			JSON.stringify({
				aud: new URL(endpoint).origin,
				exp: Math.floor(now / 1000) + 12 * 3600,
				sub: key.subject,
			}),
		),
	);
	const unsigned = `${header}.${claims}`;
	// WebCrypto's ECDSA signature is already the raw r||s form that JWS (ES256) wants.
	const signature = await crypto.subtle.sign(
		{ name: "ECDSA", hash: "SHA-256" },
		key.privateKey,
		enc.encode(unsigned),
	);
	return `vapid t=${unsigned}.${base64url(new Uint8Array(signature))}, k=${key.publicKey}`;
}

/** ECDH parameters. workers-types calls the peer key `$public`; the runtime (and spec) say `public`. */
export function ecdhWith(peer: CryptoKey): SubtleCryptoDeriveKeyAlgorithm {
	const algorithm: SubtleCryptoDeriveKeyAlgorithm = { name: "ECDH" };
	Object.assign(algorithm, { public: peer });
	return algorithm;
}

async function hkdf(
	salt: Uint8Array<ArrayBuffer>,
	ikm: Uint8Array<ArrayBuffer>,
	info: Uint8Array<ArrayBuffer>,
	bytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
	const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
	return new Uint8Array(
		await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8),
	);
}

/** Encrypts one message for one subscription: a single aes128gcm record (RFC 8291). */
export async function encrypt(
	target: Pick<PushTarget, "p256dh" | "auth">,
	plaintext: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
	const uaPublic = fromBase64url(target.p256dh);
	const authSecret = fromBase64url(target.auth);
	if (uaPublic.length !== 65 || authSecret.length < 16) {
		throw new Error("Bad subscription keys");
	}
	if (plaintext.length > RECORD_SIZE - 17 - 86) {
		throw new Error("Push message too long");
	}
	const local = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
		"deriveBits",
	]);
	if (!("privateKey" in local)) {
		throw new Error("Expected a key pair");
	}
	const raw = await crypto.subtle.exportKey("raw", local.publicKey);
	if (!("byteLength" in raw)) {
		throw new Error("Expected raw key bytes");
	}
	const asPublic = new Uint8Array(raw);
	const peer = await crypto.subtle.importKey(
		"raw",
		uaPublic,
		{ name: "ECDH", namedCurve: "P-256" },
		false,
		[],
	);
	const shared = new Uint8Array(
		await crypto.subtle.deriveBits(ecdhWith(peer), local.privateKey, 256),
	);
	const ikm = await hkdf(
		authSecret,
		shared,
		concat(enc.encode("WebPush: info\0"), uaPublic, asPublic),
		32,
	);
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
	const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
	const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
	// 0x02 marks the last (only) record; no extra padding.
	const ciphertext = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: "AES-GCM", iv: nonce },
			aes,
			concat(plaintext, new Uint8Array([2])),
		),
	);
	const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
	header.set(salt, 0);
	new DataView(header.buffer).setUint32(16, RECORD_SIZE);
	header[20] = asPublic.length;
	header.set(asPublic, 21);
	return concat(header, ciphertext);
}

export type PushOptions = {
	// Seconds the push service may hold the message for an offline device.
	ttl: number;
	urgency?: "very-low" | "low" | "normal" | "high";
	// Replaces an undelivered message with the same topic (base64url, 32 chars max).
	topic?: string;
};

/**
 * The request to hand to fetch() for one subscription. `authorization` is vapidHeader() for the
 * endpoint's origin, which can be reused for every message to the same push service.
 */
export async function pushRequest(
	authorization: string,
	target: PushTarget,
	payload: string,
	options: PushOptions,
): Promise<Request> {
	const body = await encrypt(target, enc.encode(payload));
	const headers: Record<string, string> = {
		authorization,
		"content-encoding": "aes128gcm",
		"content-type": "application/octet-stream",
		ttl: String(Math.max(0, Math.floor(options.ttl))),
		urgency: options.urgency ?? "normal",
	};
	if (options.topic) {
		headers.topic = options.topic;
	}
	return new Request(target.endpoint, { method: "POST", headers, body });
}
