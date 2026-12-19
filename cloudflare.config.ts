import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

// Fixed id for the local D1 simulation so `npm run db:migrate:local` and `cf dev` share one database.
export const LOCAL_D1_ID = "00000000-0000-4000-8000-00000000d1d1";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "marveltrack",
		compatibilityDate: "2026-12-16",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint,
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*"],
		},
		triggers: [
			// Daily: TMDB refresh, upcoming → released, streak badges (filled in over later phases).
			triggers.scheduled({ schedule: "17 9 * * *" }),
		],
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: true, headSamplingRate: 0.05 },
			issues: { enabled: true },
		},
		env: {
			// Production: after `cf d1 create --name marveltrack`, add `id: "<uuid>"` to the production options.
			DB: bindings.d1(
				mode === "production" ? { name: "marveltrack" } : { id: LOCAL_D1_ID, name: "marveltrack" },
			),
			// Cloudflare Email Service. Configure a sending domain on the account before deploy.
			EMAIL: bindings.sendEmail(),
			// "development" logs magic links to the console instead of requiring email delivery.
			APP_ENV: bindings.text(mode === "production" ? "production" : "development"),
			// From address for magic-link email; must be on a domain verified for Email Service.
			EMAIL_FROM: bindings.text("Marvel Tracker <no-reply@example.com>"),
			// Secrets: set with `cf workers secrets update` (see README).
			TMDB_API_KEY: bindings.secret(),
			// The email that may claim the first admin profile (Ijaz) on first sign-in.
			BOOTSTRAP_ADMIN_EMAIL: bindings.secret(),
		},
	},
}));
