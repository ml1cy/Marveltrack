import { bindings, defineConfig, exports, triggers } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

// ---- Deployment settings: fill these in before `npm run deploy` (see README, "Deploying") ----
// Hostname to serve the app on, e.g. "marvel.example.com". Its domain must be a zone on your
// Cloudflare account; deploy creates the DNS record and certificate.
const CUSTOM_DOMAIN = "marvel.1cy.tech";
// The id printed by `cf d1 create --name marveltrack`.
const PRODUCTION_D1_ID = "b33a937c-7dff-4b3b-a488-40dff3da8544";

// Fixed id for the local D1 simulation so `npm run db:migrate:local` and `cf dev` share one database.
export const LOCAL_D1_ID = "00000000-0000-4000-8000-00000000d1d1";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "marveltrack",
		// Also served on marveltrack.<your-subdomain>.workers.dev unless you turn that off in the dashboard.
		domains: mode === "production" && CUSTOM_DOMAIN ? [CUSTOM_DOMAIN] : undefined,
		compatibilityDate: "2026-12-16",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint,
		exports: {
			default: exports.worker(),
			// One per live quiz game, named by its join code (src/worker/quiz/room.ts).
			QuizRoom: exports.durableObject({ storage: "sqlite" }),
			// One for the whole app: pushes chat messages to everyone connected (src/worker/chat/hub.ts).
			ChatHub: exports.durableObject({ storage: "sqlite" }),
		},
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: ["/api/*"],
		},
		triggers: [
			// Daily: cleanup and badges for everyone.
			triggers.scheduled({ schedule: "17 9 * * *" }),
			// Every 15 minutes: upcoming → released, a slice of the TMDB refresh (each title about
			// once a day), party reminders, closing due polls, Discord posts.
			triggers.scheduled({ schedule: "*/15 * * * *" }),
		],
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: true, headSamplingRate: 0.05 },
			issues: { enabled: true },
		},
		env: {
			DB: bindings.d1({
				id: mode === "production" ? PRODUCTION_D1_ID || undefined : LOCAL_D1_ID,
				name: "marveltrack",
			}),
			// "production" makes the session cookie Secure even behind plain-HTTP previews.
			APP_ENV: bindings.text(mode === "production" ? "production" : "development"),
			// Local end-to-end runs only: set TMDB_API_BASE in .dev.vars to point TMDB calls at a fake
			// server. Empty (the real TMDB) everywhere else.
			TMDB_API_BASE: mode === "production" ? bindings.text("") : bindings.secret(),
			// Secrets: set with `cf workers secrets update <NAME>` (see README).
			TMDB_API_KEY: bindings.secret(),
			// One-time code for /setup, where the first admin (Ijaz) picks a username and password.
			SETUP_CODE: bindings.secret(),
			// Push notifications: a P-256 key as JWK JSON, made by `npm run vapid` (see README).
			// Push stays off until it's set.
			VAPID_KEY: bindings.secret(),
		},
	},
}));
