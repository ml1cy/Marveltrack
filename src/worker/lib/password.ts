// PBKDF2-SHA256 password hashing with WebCrypto (Workers has no bcrypt/argon2 built in).
// Format: pbkdf2$sha256$<iterations>$<salt b64>$<hash b64>
// 50k iterations costs ~7 ms CPU, inside the Workers Free plan's 10 ms limit. On Workers Paid,
// raise this (Workers caps PBKDF2 at 100k); older hashes are upgraded on the next sign-in.
export const PBKDF2_ITERATIONS = 50_000;

const enc = new TextEncoder();

async function derive(
	password: string,
	salt: Uint8Array,
	iterations: number,
): Promise<ArrayBuffer> {
	const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
		"deriveBits",
	]);
	return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}

export async function hashPassword(
	password: string,
	iterations = PBKDF2_ITERATIONS,
): Promise<string> {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const hash = await derive(password, salt, iterations);
	return `pbkdf2$sha256$${iterations}$${toB64(salt)}$${toB64(new Uint8Array(hash))}`;
}

/** Constant-time check. A missing hash still does the work, so unknown usernames take as long. */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
	const parts = stored?.split("$") ?? [];
	const [scheme, algo, iter, saltB64, hashB64] = parts;
	const valid = parts.length === 5 && scheme === "pbkdf2" && algo === "sha256" && Number(iter) > 0;
	const iterations = valid ? Number(iter) : PBKDF2_ITERATIONS;
	const salt = valid && saltB64 ? fromB64(saltB64) : new Uint8Array(16);
	const expected = valid && hashB64 ? fromB64(hashB64) : new Uint8Array(32);
	const actual = new Uint8Array(await derive(password, salt, iterations));
	return timingSafeEqual(actual, expected) && valid;
}

export function needsRehash(stored: string): boolean {
	return Number(stored.split("$")[2]) < PBKDF2_ITERATIONS;
}

/** Compares two strings in constant time (via their SHA-256 digests, which have equal length). */
export async function safeEqualStrings(a: string, b: string): Promise<boolean> {
	const [da, db] = await Promise.all([
		crypto.subtle.digest("SHA-256", enc.encode(a)),
		crypto.subtle.digest("SHA-256", enc.encode(b)),
	]);
	return timingSafeEqual(new Uint8Array(da), new Uint8Array(db));
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
	let diff = a.length ^ b.length;
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
	}
	return diff === 0;
}

function toB64(bytes: Uint8Array): string {
	let s = "";
	for (const b of bytes) {
		s += String.fromCharCode(b);
	}
	return btoa(s);
}

function fromB64(s: string): Uint8Array {
	const bin = atob(s);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) {
		out[i] = bin.charCodeAt(i);
	}
	return out;
}
