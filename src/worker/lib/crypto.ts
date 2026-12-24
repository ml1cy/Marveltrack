// Tokens are 32 random bytes, base64url-encoded. Only SHA-256 hashes are stored.

export function randomToken(bytes = 32): string {
	const buf = new Uint8Array(bytes);
	crypto.getRandomValues(buf);
	return base64url(buf);
}

export async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function base64url(buf: Uint8Array): string {
	let s = "";
	for (const b of buf) {
		s += String.fromCharCode(b);
	}
	return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Decodes base64url (padding optional); throws on anything else. */
export function fromBase64url(text: string): Uint8Array<ArrayBuffer> {
	if (!/^[\w-]*={0,2}$/.test(text)) {
		throw new Error("Not base64url");
	}
	const raw = atob(text.replaceAll("-", "+").replaceAll("_", "/").replace(/=+$/, ""));
	const out = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) {
		out[i] = raw.charCodeAt(i);
	}
	return out;
}
