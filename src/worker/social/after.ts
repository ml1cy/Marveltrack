import { flushDiscord } from "./discord.ts";
import { awardBadges } from "./service.ts";

/** Follow-up work after a change; never throws, so it can't break the response. */
export async function afterMutation(d1: D1Database, touched?: Array<number>): Promise<void> {
	try {
		if (touched && touched.length > 0) {
			await awardBadges(d1, touched);
		}
		await flushDiscord(d1);
	} catch (error) {
		console.error("after-mutation work failed", error instanceof Error ? error.message : "unknown");
	}
}
