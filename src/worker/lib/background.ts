import type { Context } from "hono";

/** Run work after the response when an ExecutionContext exists; otherwise await it (tests, scripts). */
export async function background(c: Context, work: Promise<unknown>): Promise<void> {
	let ctx: { waitUntil(promise: Promise<unknown>): void } | undefined;
	try {
		ctx = c.executionCtx;
	} catch {
		ctx = undefined;
	}
	if (ctx) {
		ctx.waitUntil(work);
	} else {
		await work;
	}
}
