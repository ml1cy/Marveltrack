export class ApiError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
	const res = await fetch(`/api${path}`, {
		method,
		credentials: "same-origin",
		headers: body === undefined ? undefined : { "content-type": "application/json" },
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
