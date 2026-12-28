import { noticeBadges } from "../push/events.ts";
import type { PushEnv } from "../push/service.ts";
import { collectFeed, flushPush } from "../push/service.ts";
import { flushDiscord } from "./discord.ts";
import { awardBadges } from "./service.ts";

/**
 * Follow-up work after a change: badges it may have earned, new activity to Discord, and push
 * notifications (from the feed, and any the change queued). Never throws, so it can't break the
 * response.
 */
export async function afterMutation(env: PushEnv, touched?: Array<number>): Promise<void> {
	try {
		if (touched && touched.length > 0) {
			await noticeBadges(env.DB, await awardBadges(env.DB, touched));
		}
		await flushDiscord(env.DB);
	} catch (error) {
		console.error("after-mutation work failed", error instanceof Error ? error.message : "unknown");
	}
	await sendPush(env);
}

/** Queues notifications for new feed events and sends what's waiting; never throws. */
export async function sendPush(env: PushEnv, budget?: number): Promise<void> {
	try {
		await collectFeed(env.DB);
		await flushPush(env, { budget });
	} catch (error) {
		console.error("push work failed", error instanceof Error ? error.message : "unknown");
	}
}
