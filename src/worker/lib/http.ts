import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { z } from "zod";

/** Parse and validate a JSON body; responds 400 with field errors on failure. */
export async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
	let raw: unknown;
	try {
		raw = await c.req.json();
	} catch {
		throw new HTTPException(400, { message: "Expected a JSON body" });
	}
	const result = schema.safeParse(raw);
	if (!result.success) {
		const issue = result.error.issues[0];
		throw new HTTPException(400, {
			message: issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "Invalid body",
		});
	}
	return result.data;
}

export function parseId(value: string | undefined): number {
	const n = Number(value);
	if (!Number.isInteger(n) || n <= 0) {
		throw new HTTPException(400, { message: "Invalid id" });
	}
	return n;
}

/** Parse and validate a query string; responds 400 like parseBody. */
export function parseQuery<T extends z.ZodType>(c: Context, schema: T): z.output<T> {
	const result = schema.safeParse(c.req.query());
	if (!result.success) {
		const issue = result.error.issues[0];
		throw new HTTPException(400, {
			message: issue ? `${issue.path.join(".") || "query"}: ${issue.message}` : "Invalid query",
		});
	}
	return result.data;
}
