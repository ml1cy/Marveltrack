import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vite-plus/test";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// Every test starts from a freshly migrated database: empty tables plus the seed migration's rows.
beforeEach(async () => {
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
	// As 0009_groups does on a live database: everyone seeded is in group 1 with the queue.
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO groups (id, name, emoji, created_by, created_at)
			VALUES (1, 'The Crew', '🍿', (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1), 0)`,
		),
		env.DB.prepare(
			"INSERT INTO group_members (group_id, user_id, role, joined_at) SELECT 1, id, role, 0 FROM users",
		),
		env.DB.prepare("UPDATE lists SET group_id = 1 WHERE kind = 'group'"),
		// As 0012_catalog_version does: the row its triggers change, so catalog caching is on.
		env.DB.prepare(
			"INSERT OR REPLACE INTO settings (key, value) VALUES ('catalog_version', lower(hex(randomblob(8))))",
		),
	]);
});
