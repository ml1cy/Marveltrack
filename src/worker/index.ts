import app from "./app.ts";
import { closePolls } from "./together/service.ts";

export default {
	fetch: app.fetch,

	async scheduled(_controller, env) {
		// Phase 6 adds TMDB refresh, provider sync, upcoming → released and streak badges.
		// For now: clear expired sessions, old links and rate-limit windows, and close due polls.
		const now = Date.now();
		await env.DB.batch([
			env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?1").bind(now),
			env.DB.prepare("DELETE FROM invites WHERE expires_at < ?1").bind(now - 30 * 86_400_000),
			env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?1").bind(now - 86_400_000),
		]);
		// Polls past their closing time also close when anyone loads them; this catches the rest.
		await closePolls(env.DB, undefined, now);
	},
} satisfies ExportedHandler<Env>;
