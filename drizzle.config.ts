import { defineConfig } from "drizzle-kit";

// Generates SQL migrations into ./migrations; apply them with `npm run db:migrate:local|remote`.
export default defineConfig({
	dialect: "sqlite",
	schema: "./src/worker/db/schema.ts",
	out: "./migrations",
});
