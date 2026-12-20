import app from "./app.ts";
import { flushDiscord, sendPartyReminders } from "./social/discord.ts";
import { awardBadges } from "./social/service.ts";
import { closePolls } from "./together/service.ts";

const DAILY = "17 9 * * *";

export default {
	fetch: app.fetch,

	async scheduled(controller, env) {
		const now = Date.now();
		if (controller.cron === DAILY) {
			// Phase 6 adds TMDB refresh, provider sync and upcoming → released.
			await env.DB.batch([
				env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?1").bind(now),
				env.DB.prepare("DELETE FROM invites WHERE expires_at < ?1").bind(now - 30 * 86_400_000),
				env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?1").bind(now - 86_400_000),
			]);
			// Badges are also checked after each watch, rating and party; this catches the rest.
			await awardBadges(env.DB, undefined, now);
		}
		// Every run (the daily one and every 15 minutes): polls past their closing time,
		// party reminders, and anything not yet posted to Discord.
		await closePolls(env.DB, undefined, now);
		await sendPartyReminders(env.DB, now);
		await flushDiscord(env.DB);
	},
} satisfies ExportedHandler<Env>;
