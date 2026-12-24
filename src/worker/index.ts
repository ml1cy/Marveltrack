import app from "./app.ts";
export { ChatHub } from "./chat/hub.ts";
export { QuizRoom } from "./quiz/room.ts";
import { CRON_SYNC_BATCH, flipReleased, syncDue } from "./catalog/sync.ts";
import { Tmdb } from "./import/tmdb.ts";
import { sendPush } from "./social/after.ts";
import { flushDiscord, sendPartyReminders } from "./social/discord.ts";
import { awardBadges } from "./social/service.ts";
import { closePolls } from "./together/service.ts";

const DAILY = "17 9 * * *";
const CRON_PUSH_BUDGET = 25;

export default {
	fetch: app.fetch,

	async scheduled(controller, env) {
		const now = Date.now();
		if (controller.cron === DAILY) {
			await env.DB.batch([
				env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?1").bind(now),
				env.DB.prepare("DELETE FROM invites WHERE expires_at < ?1").bind(now - 30 * 86_400_000),
				env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?1").bind(now - 86_400_000),
			]);
			// Badges are also checked after each watch, rating and party; this catches the rest.
			await awardBadges(env.DB, undefined, now);
		}
		// Every run (the daily one and every 15 minutes): upcoming titles whose date has come, a
		// slice of the TMDB refresh (each title comes due about once a day), polls past their
		// closing time, party reminders, anything not yet posted to Discord, and notifications.
		await flipReleased(env.DB, now);
		const tmdb = Tmdb.fromEnv(env);
		if (tmdb) {
			try {
				await syncDue(env.DB, tmdb, { limit: CRON_SYNC_BATCH, now });
			} catch (error) {
				console.error("tmdb refresh failed", error instanceof Error ? error.message : "unknown");
			}
		}
		await closePolls(env.DB, undefined, now);
		await sendPartyReminders(env.DB, now);
		await flushDiscord(env.DB);
		// Push notifications: new feed events, reminders, and anything left over from requests.
		await sendPush(env, CRON_PUSH_BUDGET);
	},
} satisfies ExportedHandler<Env>;
