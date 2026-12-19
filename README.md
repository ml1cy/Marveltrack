# Marvel Tracker

A private web app where a group of friends track which Marvel movies, shows, One-Shots and specials they've watched, rate them, rank them, and plan group watches. See [CLAUDE.md](CLAUDE.md) for the full product spec and build plan.

**Status:** Phase 1 (Foundation) is done: invite-only magic-link sign-in, sessions, admin members & invites, and import of the original list with a TMDB review screen.

## Stack

Cloudflare Workers (one Worker serves the API and the SPA) · Hono · D1 + Drizzle · React + React Router + Tailwind (Vite) · the `cf` CLI with a typed `cloudflare.config.ts`.

```
src/worker/   API (Hono), auth, D1 schema, import pipeline, cron handler
src/client/   React SPA
src/shared/   request schemas (zod) and response types used by both
migrations/   SQL migrations (drizzle-kit) + member seed
test/         Workers-runtime tests (Vitest + @cloudflare/vitest-plugin)
```

## Local development

```sh
npm install
cp .dev.vars.example .dev.vars     # set BOOTSTRAP_ADMIN_EMAIL; TMDB_API_KEY is optional
npm run db:migrate:local
npm run dev
```

Sign in with the `BOOTSTRAP_ADMIN_EMAIL` address: it claims the admin profile (Ijaz). In development no email is sent; magic links are printed in the dev server's terminal (`[dev] login link: …`).

Then in **Admin → Import review**, either match the list on TMDB (needs `TMDB_API_KEY`) or choose **Import without TMDB**, then **Import titles**.

| Command                           | What it does                                                 |
| --------------------------------- | ------------------------------------------------------------ |
| `npm test`                        | Run the test suite in the Workers runtime                    |
| `npm run typecheck`               | Regenerate binding types and type-check Worker + client      |
| `npm run lint` / `npm run format` | Oxlint (Cloudflare preset) / formatter                       |
| `npm run db:generate`             | Generate a migration after editing `src/worker/db/schema.ts` |
| `npm run build`                   | Build Worker + SPA                                           |

## Deploying

1. `cf auth login`
2. Create the database: `cf d1 create --name marveltrack`, then put its id in the production branch of the `DB` binding in `cloudflare.config.ts`.
3. Apply migrations: `npm run db:migrate:remote -- <database-id>`
4. Email: set up Cloudflare Email Service sending for a domain you own and change `EMAIL_FROM` in `cloudflare.config.ts` to an address on it.
5. `npm run deploy`, then set the secrets: `cf workers secrets update BOOTSTRAP_ADMIN_EMAIL` and `cf workers secrets update TMDB_API_KEY`.
6. Sign in with the bootstrap email, invite everyone from **Admin**, and run the import.

TMDB data and images are provided by TMDB; this product uses the TMDB API but is not endorsed or certified by TMDB.
