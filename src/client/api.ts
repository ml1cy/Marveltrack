export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

const GROUP_KEY = "mt.group";

function storedGroup(): number | null {
	try {
		const n = Number(localStorage.getItem(GROUP_KEY));
		return Number.isSafeInteger(n) && n > 0 ? n : null;
	} catch {
		return null;
	}
}

// The friend group pages are about. Sent with every request; the server falls back to your
// first group if it's missing or one you've left.
let activeGroup: number | null = storedGroup();

export const currentGroup = () => activeGroup;

export function setCurrentGroup(id: number | null) {
	activeGroup = id;
	try {
		if (id === null) {
			localStorage.removeItem(GROUP_KEY);
		} else {
			localStorage.setItem(GROUP_KEY, String(id));
		}
	} catch {
		// Private mode: it lasts until the tab closes.
	}
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
	const headers: Record<string, string> = {};
	if (body !== undefined) {
		headers["content-type"] = "application/json";
	}
	if (activeGroup !== null) {
		headers["X-Group"] = String(activeGroup);
	}
	const res = await fetch(`/api${path}`, {
		method,
		credentials: "same-origin",
		headers,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await res.text();
	const data = text ? safeJson(text) : null;
	if (!res.ok) {
		const message =
			data &&
			typeof data === "object" &&
			"error" in data &&
			typeof data.error === "string" &&
			data.error
				? data.error
				: `Request failed (${res.status})`;
		throw new ApiError(res.status, message);
	}
	return data as T;
}

/** A request whose response body isn't needed. */
export async function send(method: string, path: string, body?: unknown): Promise<void> {
	await api<unknown>(method, path, body);
}

function safeJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

export const tmdbImage = (path: string | null, size: "w92" | "w185" | "w342" = "w92") =>
	path ? `https://image.tmdb.org/t/p/${size}${path}` : null;
