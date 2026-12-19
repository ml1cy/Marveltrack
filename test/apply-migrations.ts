import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vite-plus/test";
import { devOutbox } from "../src/worker/auth/email.ts";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Every test starts from a freshly migrated database: empty tables plus the seed migration's rows.
beforeEach(async () => {
	devOutbox.length = 0;
	const { results } = await env.DB.prepare(
		"SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('d1_migrations', '_cf_KV', '_cf_METADATA')",
	).all<{ name: string }>();
	await env.DB.batch([
		env.DB.prepare("PRAGMA defer_foreign_keys = ON"),
		...results.map((t) => env.DB.prepare(`DELETE FROM "${t.name}"`)),
		env.DB.prepare("DELETE FROM sqlite_sequence"),
	]);
	const seed = env.TEST_MIGRATIONS.filter((m) => m.name.includes("seed"));
	for (const m of seed) {
		await env.DB.batch(m.queries.map((q) => env.DB.prepare(q)));
	}
});
